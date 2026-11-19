# WS1 — Warehouse & Inventory — INTEGRATION spec

Module file: `modules/warehouse.js` · Tests: `modules/warehouse.test.js`
(27 tests, all passing standalone — see §10.)

**How to integrate:** inline `modules/warehouse.js` into `pos-base.html` at the
end of the main `<script>`, before the `/* ---------------- boot ---------------- */`
section (per `modules/README.md`), then apply the surgical edits below IN ORDER.
Every edit gives the EXACT old text (copied from `pos-base.html`, 18 Nov 2026)
and the new text. Where the same line occurs twice, the following line is
included to disambiguate.

**Do NOT edit:** `build.py`, `test-frontend.js`, or any other shared file.
After inlining, rebuild (`npm run build:frontend`) so `src/index.html`
picks the module up, then run the test suites (§10).

---

## 1. New DB collections + field shapes

### `DB.warehouses` — new collection
```js
{id, name, type, address, active, ts}
// type: 'shop' | 'warehouse' | 'godown'; active: bool (deactivate instead of delete)
// Fixed default ids (seeded in seedDB + migrateDB):
//   {id:"wh-shop",   name:"Shop",   type:"shop"}
//   {id:"wh-godown", name:"Godown", type:"godown"}
```

### `DB.companies` — new collection (manufacturer/brand master)
```js
{id, name, type, category, phone, address, ts}
// type: 'multinational' | 'national' | 'local'
// category: 'fertilizer' | 'pesticide' | 'seed' | 'other'
// phone/address are optional ("" when empty).
// NOTE: Companies are the BRAND master, separate from Suppliers (the party
// you buy from). Do not merge with DB.suppliers.
```

### `DB.stockTransfers` — new collection (transfer log, append-only)
```js
{id, date, ts, productId, productName, batchId, batchNo,
 fromWarehouseId, toWarehouseId, qty, unit, cost, note, by}
// cost = unit cost of the moved batch (for value tracking); by = "Name (role)".
// No delete UI — transfers are a permanent log.
```

### Changed shapes (existing collections)
```js
// Batch (inside product.batches[]): gains warehouseId (default 'wh-shop')
{id, qty, origQty, cost, date, ref, expiry, batchNo, mfg, warehouseId}

// Product: gains two fields
priority: 'high' | 'medium' | 'low'   // default 'medium'
companyId: string                      // "" = unlinked; manufacturer text stays as fallback

// Settings: gains one sub-object
settings.warehouse = {expiryWarnDays: 30}   // near-expiry warning window, 1–365
```

### Sync
All three collections are plain id+ts record lists, so they travel with the
existing whole-DB push/pull. They are added to the merge lists (E3/E4) and
tombstone lists (E3b/E4b/E5). **No Apps Script change is needed** — the `.gs`
moves the whole DB JSON. (The sheet's pretty-tabs do not render the new
collections; that is out of scope.)

---

## 2. seedDB + migrateDB

### E1a — `seedDB()`: settings gain `warehouse`
OLD:
```js
      dealerLicence:"", logo:"", setupDone:false
    },
```
NEW:
```js
      dealerLicence:"", logo:"", setupDone:false,
      warehouse:{expiryWarnDays:30}
    },
```

### E1b — `seedDB()`: new collections (with default warehouses)
OLD:
```js
    products: SEED_PRODUCTS, customers: [], sales: [], purchases: [],
    payments: [], parked: [], holds: [], tempLedger: [], logs: [], suppliers: []
```
NEW:
```js
    products: SEED_PRODUCTS, customers: [], sales: [], purchases: [],
    payments: [], parked: [], holds: [], tempLedger: [], logs: [], suppliers: [],
    warehouses: [
      {id:"wh-shop", name:"Shop", type:"shop", address:"", active:true, ts:Date.now()},
      {id:"wh-godown", name:"Godown", type:"godown", address:"", active:true, ts:Date.now()}
    ],
    companies: [], stockTransfers: []
```

### E2a — `migrateDB()`: collections init + default warehouse seeding
OLD:
```js
  ["holds","tempLedger","products","customers","sales","purchases","payments","parked","logs","suppliers","deleted"].forEach(k=>{ if(!DB[k]) DB[k]=[]; });
```
NEW:
```js
  ["holds","tempLedger","products","customers","sales","purchases","payments","parked","logs","suppliers","deleted","warehouses","companies","stockTransfers"].forEach(k=>{ if(!DB[k]) DB[k]=[]; });
  // WS1 warehouses: default Shop + Godown (fixed ids — batches default to wh-shop)
  if(!DB.warehouses.some(w=>w.id==="wh-shop")) DB.warehouses.unshift({id:"wh-shop", name:"Shop", type:"shop", address:"", active:true, ts:Date.now()});
  if(!DB.warehouses.some(w=>w.id==="wh-godown")) DB.warehouses.push({id:"wh-godown", name:"Godown", type:"godown", address:"", active:true, ts:Date.now()});
```

### E2b — `migrateDB()`: product defaults (priority + companyId)
OLD:
```js
    if(p.cost===undefined||p.cost===null) p.cost=0;
    if(p.price===undefined||p.price===null) p.price=0;
  });
```
NEW:
```js
    if(p.cost===undefined||p.cost===null) p.cost=0;
    if(p.price===undefined||p.price===null) p.price=0;
    if(p.priority===undefined||["high","medium","low"].indexOf(p.priority)<0) p.priority="medium";
    if(p.companyId===undefined) p.companyId="";
  });
```

### E2c — `migrateDB()`: batches gain `warehouseId` (existing stock = Shop)
OLD:
```js
  DB.products.forEach(p=>{ (p.batches||[]).forEach(b=>{ if(b.origQty===undefined) b.origQty=Number(b.qty)||0; if(b.expiry===undefined) b.expiry=""; }); });
```
NEW:
```js
  DB.products.forEach(p=>{ (p.batches||[]).forEach(b=>{ if(b.origQty===undefined) b.origQty=Number(b.qty)||0; if(b.expiry===undefined) b.expiry=""; if(b.warehouseId===undefined) b.warehouseId="wh-shop"; }); });
```

### E2d — `migrateDB()`: settings defaults
OLD:
```js
  if(s.setupDone===undefined) s.setupDone=!!s.shopName;
```
NEW:
```js
  if(s.setupDone===undefined) s.setupDone=!!s.shopName;
  if(!s.warehouse) s.warehouse={};
  if(s.warehouse.expiryWarnDays===undefined) s.warehouse.expiryWarnDays=30;
```

---

## 3. Merge / tombstones

### E3a — `mergeLoadDB()`: merge the new collections
OLD (disambiguated by the following line — this is the `emb[k]` variant):
```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","logs"].forEach(k=>{
    const m=byId(emb[k]); const noId=[]; const noIdSeen={};
```
NEW:
```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","logs","warehouses","companies","stockTransfers"].forEach(k=>{
    const m=byId(emb[k]); const noId=[]; const noIdSeen={};
```

### E3b — `mergeLoadDB()`: tombstone filter (the `out[k]=` variant)
OLD:
```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","products"].forEach(k=>{
    out[k]=(out[k]||[]).filter(r=>{ if(!r||!r.id) return true; const t=tombMap[r.id]; return !(t && Number(r.ts||0)<=t); });
  });
```
NEW:
```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","products","warehouses","companies"].forEach(k=>{
    out[k]=(out[k]||[]).filter(r=>{ if(!r||!r.id) return true; const t=tombMap[r.id]; return !(t && Number(r.ts||0)<=t); });
  });
```
(`stockTransfers` is append-only — no deletes, so no tombstones needed.)

### E4a — `mergeSheetDB()`: merge the new collections
OLD (disambiguated by the following line — this is the `mergeList` variant):
```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","logs"].forEach(k=>{
    DB[k]=mergeList(local[k], remote[k]);
  });
```
NEW:
```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","logs","warehouses","companies","stockTransfers"].forEach(k=>{
    DB[k]=mergeList(local[k], remote[k]);
  });
```

### E4b — `mergeSheetDB()`: tombstone filter (the `DB[k]=` variant)
OLD:
```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","products"].forEach(k=>{
    DB[k]=(DB[k]||[]).filter(r=>{ if(!r||!r.id) return true; const t=tombMap[r.id]; return !(t && Number(r.ts||0)<=t); });
  });
```
NEW:
```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","products","warehouses","companies"].forEach(k=>{
    DB[k]=(DB[k]||[]).filter(r=>{ if(!r||!r.id) return true; const t=tombMap[r.id]; return !(t && Number(r.ts||0)<=t); });
  });
```

### E5 — `applyTombstones()`: same two collections
OLD (disambiguated by the following line — this is the `if(!DB[k]) return;` variant):
```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","products"].forEach(k=>{
    if(!DB[k]) return;
```
NEW:
```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","products","warehouses","companies"].forEach(k=>{
    if(!DB[k]) return;
```

---

## 4. Batches: warehouseId + FEFO

### E6 — `ensureBatches()`: opening-balance batch gets a warehouse
OLD:
```js
    p.batches = q>0 ? [{id:uid("bt"), qty:q, cost:Math.round((Number(p.cost)||0)*100)/100, date:todayStr(), ref:"opening balance", expiry:""}] : [];
```
NEW:
```js
    p.batches = q>0 ? [{id:uid("bt"), qty:q, cost:Math.round((Number(p.cost)||0)*100)/100, date:todayStr(), ref:"opening balance", expiry:"", warehouseId:"wh-shop"}] : [];
```

### E7 — `addBatch()`: accept `opts.warehouseId` (default Shop)
OLD:
```js
  const b={id:uid("bt"), qty:qty, origQty:qty, cost:Math.round(Number(cost)*100)/100, date:date||todayStr(), ref:ref||"", expiry:(opts&&opts.expiry)||"", batchNo:(opts&&opts.batchNo)||"", mfg:(opts&&opts.mfg)||""};
```
NEW:
```js
  const b={id:uid("bt"), qty:qty, origQty:qty, cost:Math.round(Number(cost)*100)/100, date:date||todayStr(), ref:ref||"", expiry:(opts&&opts.expiry)||"", batchNo:(opts&&opts.batchNo)||"", mfg:(opts&&opts.mfg)||"", warehouseId:(opts&&opts.warehouseId)||"wh-shop"};
```

### E8 — `consumeFIFO()`: replace FIFO with FEFO (one-line delegation)
The FEFO engine lives in the module (`wh_consumeFEFO`, same signature and
same return shape `[{bid, qty, cost, date}]`), so the function name is kept
and all callers (`saveSale`, `doAdjust`, `doPickHold`) work unchanged.
OLD:
```js
function consumeFIFO(p, qty, preferBid){
  ensureBatches(p);
  let rem=Math.round(Number(qty)*100)/100;
  const used=[];
  const takeFrom=(b)=>{
    if(rem<=1e-9) return;
    const take=Math.min(Number(b.qty)||0, rem);
    if(take>1e-9){ b.qty=Math.round((b.qty-take)*100)/100; used.push({bid:b.id, qty:take, cost:b.cost, date:b.date}); rem=Math.round((rem-take)*100)/100; }
  };
  if(preferBid){
    const pref=(p.batches||[]).find(b=>b.id===preferBid);
    if(pref) takeFrom(pref);
  }
  for(const b of p.batches){
    if(rem<=1e-9) break;
    takeFrom(b);
  }
  p.batches=p.batches.filter(b=>(Number(b.qty)||0)>1e-9);
  syncStockFromBatches(p);
  return used;
}
```
NEW:
```js
function consumeFIFO(p, qty, preferBid){
  // WS1: FEFO — earliest-expiring sellable batch first (see warehouse.js wh_consumeFEFO).
  // Name kept so saveSale/doAdjust/doPickHold keep working unchanged.
  return wh_consumeFEFO(p, qty, preferBid);
}
```

### E8b — section comment above `ensureBatches()` (cosmetic, recommended)
OLD:
```js
/* ---------------- FIFO stock batches (jo maal pehle aaya, wo pehle bikega) ---------------- */
```
NEW:
```js
/* ---------------- FEFO stock batches (jo batch pehle expire hogi, wo pehle bikegi; expired kabhi nahi) ---------------- */
```

### E9 — `availStock()`: expired stock is not available to sell
OLD:
```js
function availStock(p){ return Math.round(((Number(p.stock)||0)-heldQty(p.id))*100)/100; }
```
NEW:
```js
function availStock(p){ return Math.round((wh_sellableQty(p)-heldQty(p.id))*100)/100; }
```
This one edit fixes `addToDraft`, the sale-search "avail" display, the
`saveSale` stock check, and hold availability in one place — expired stock
can no longer be added to a bill at all.

---

## 5. Counter: expired-batch block + batch selector

### E10 — `saveSale()`: refuse a hand-picked expired batch (backstop)
OLD:
```js
  for(const it of draft.items){ const p=prodById(it.pid); let av=p?availStock(p):0;
    if(editOld){ const oit=editOld.items.find(x=>x.pid===it.pid); if(oit) av+=(Number(oit.qty)||0); }
    if(p && it.qty>av){ toast("Stock kam hai: "+p.name+" (sirf "+fmtNum(av)+" available)", "err"); return; } }
```
NEW:
```js
  for(const it of draft.items){ const p=prodById(it.pid); let av=p?availStock(p):0;
    if(editOld){ const oit=editOld.items.find(x=>x.pid===it.pid); if(oit) av+=(Number(oit.qty)||0); }
    if(p && it.batchSel){ const be=wh_expiredBatchError(p, it.batchSel); if(be){ toast(be, "err"); return; } }
    if(p && it.qty>av){ toast("Stock kam hai: "+p.name+" (sirf "+fmtNum(av)+" available)", "err"); return; } }
```
(The `it.qty>av` check already blocks overselling sellable stock once E9 is
applied; this line adds the specific expired-batch message.)

### E10b — `saveSale()` comment (cosmetic, recommended)
OLD:
```js
  // FIFO: sab se purani batch se pehle stock katega (ya cashier ki chuni hui batch pehle)
```
NEW:
```js
  // FEFO: pehle expire hone wali batch se stock katega (ya cashier ki chuni hui batch pehle; expired kabhi nahi)
```

### E11 — `vNewSale()`: batch selector shows expiry + warehouse, disables expired
OLD:
```js
    '<td><select style="max-width:190px" onchange="draftBatch('+i+',this.value)"><option value="">Auto (pehle aaya hua)</option>'+(p?(p.batches||[]).filter(b=>(Number(b.qty)||0)>0).map(b=>'<option value="'+b.id+'"'+(it.batchSel===b.id?' selected':'')+'>'+esc((b.batchNo?b.batchNo+' • ':"")+(b.ref||'Batch')+' • '+fmtNum(b.qty)+' '+esc(it.unit)+' • '+fmtDate(b.date))+'</option>').join(""):"")+'</select></td><td><input type="number" min="0" step="any" value="'+it.qty+'" style="width:80px" onchange="draftQty('+i+',this.value)"></td>'+
```
NEW:
```js
    '<td><select style="max-width:220px" onchange="draftBatch('+i+',this.value)">'+wh_batchOptionsHTML(p, it.batchSel)+'</select></td><td><input type="number" min="0" step="any" value="'+it.qty+'" style="width:80px" onchange="draftQty('+i+',this.value)"></td>'+
```
`wh_batchOptionsHTML` renders batches in FEFO order with expiry date,
warehouse name, a near-expiry warning ("N din baqi!"), and expired batches
as `disabled` options labelled "EXPIRED — blocked".

### E12 — `doAdjust()`: adjustment-down may write off expired stock
FEFO skips expired batches, so a pure `consumeFIFO` call could not zero out
expired stock. An adjustment is a write-off, not a sale.
OLD:
```js
  if(q>cur+1e-9) addBatch(p, q-cur, Number(p.cost)||0, "adjustment: "+r);
  else if(q<cur-1e-9) consumeFIFO(p, cur-q);
```
NEW:
```js
  if(q>cur+1e-9) addBatch(p, q-cur, Number(p.cost)||0, "adjustment: "+r);
  else if(q<cur-1e-9) wh_consumeFEFO(p, cur-q, "", {includeExpired:true}); // adjustment = write-off, expired bhi hat sakta hai
```

---

## 6. Inventory + product detail + product form

### E13a — `vInventory()` state: priority filter variable
OLD:
```js
let invQ="", invCat="all", invLow=false, invOff=false;
```
NEW:
```js
let invQ="", invCat="all", invLow=false, invOff=false, invPri="all";
```

### E13b — `vInventory()` filter: priority
OLD:
```js
    const okL=!invLow||(Number(p.stock)||0)<=(Number(p.alertQty)||0);
    const okA=!invOff||p.active===false;
    return okQ&&okC&&okL&&okA;
```
NEW:
```js
    const okL=!invLow||(Number(p.stock)||0)<=(Number(p.alertQty)||0);
    const okA=!invOff||p.active===false;
    const okP=invPri==="all"||wh_priorityOf(p)===invPri;
    return okQ&&okC&&okL&&okA&&okP;
```

### E13c — `vInventory()` filter-active flag
OLD:
```js
  const fActive=invQ!==""||invCat!=="all"||invLow||invOff;
```
NEW:
```js
  const fActive=invQ!==""||invCat!=="all"||invLow||invOff||invPri!=="all";
```

### E13d — `vInventory()` toolbar: priority dropdown (after the category dropdown)
OLD:
```js
    <select onchange="invCat=this.value;render()">${cats.map(c=>'<option value="'+esc(c)+'"'+(invCat===c?" selected":"")+'>'+esc(c==="all"?"All Categories":c)+'</option>').join("")}</select>
```
NEW:
```js
    <select onchange="invCat=this.value;render()">${cats.map(c=>'<option value="'+esc(c)+'"'+(invCat===c?" selected":"")+'>'+esc(c==="all"?"All Categories":c)+'</option>').join("")}</select>
    <select onchange="invPri=this.value;render()"><option value="all">All Priorities</option>${wh_PRIORITIES.map(pr=>'<option value="'+pr+'"'+(invPri===pr?" selected":"")+'>'+wh_priorityLabel(pr)+'</option>').join("")}</select>
```

### E13e — `vInventory()` clear-filters button
OLD:
```js
onclick="invQ=\'\';invCat=\'all\';invLow=false;invOff=false;render()"
```
NEW:
```js
onclick="invQ=\'\';invCat=\'all\';invLow=false;invOff=false;invPri=\'all\';render()"
```

### E13f — `vInventory()` table header: Priority column
OLD:
```js
  ${list.length? '<table class="tbl"><tr><th>Product</th><th>Category</th><th class="num">Stock</th><th class="num">Cost</th><th class="num">Sale Price</th><th>Status</th><th></th></tr>'+
```
NEW:
```js
  ${list.length? '<table class="tbl"><tr><th>Product</th><th>Category</th><th>Priority</th><th class="num">Stock</th><th class="num">Cost</th><th class="num">Sale Price</th><th>Status</th><th></th></tr>'+
```

### E13g — `vInventory()` row: priority badge + stock-per-warehouse
OLD (unique substring of the row template):
```js
</div></td><td>'+esc(p.category||"General")+'</td><td class="num">'+fmtNum(p.stock)+' '+esc(p.unit)+'</td><td class="num">
```
NEW:
```js
</div></td><td>'+esc(p.category||"General")+'</td><td>'+wh_priorityBadge(p)+'</td><td class="num">'+fmtNum(p.stock)+' '+esc(p.unit)+wh_stockPerWarehouseHTML(p)+'</td><td class="num">
```

### E14a — `viewProduct()`: stock-per-warehouse line (before the Batch/MFG/Expiry line)
OLD:
```js
  (p.batchNo||p.mfg||p.exp?'<p class="mb small"><b>Batch:</b> '+esc(p.batchNo||"—")+' &nbsp; <b>MFG:</b> '+esc(p.mfg||"—")+' &nbsp; <b>Expiry:</b> '+esc(p.exp||"—")+'</p>':"")+
```
NEW:
```js
  '<p class="mb small"><b>Stock by warehouse:</b> '+wh_stockPerWarehouseText(p)+'</p>'+
  (p.batchNo||p.mfg||p.exp?'<p class="mb small"><b>Batch:</b> '+esc(p.batchNo||"—")+' &nbsp; <b>MFG:</b> '+esc(p.mfg||"—")+' &nbsp; <b>Expiry:</b> '+esc(p.exp||"—")+'</p>':"")+
```

### E14b — `viewProduct()`: Warehouse column in the batches table
OLD:
```js
  (p.batches&&p.batches.length?'<h3>Batches (har purchase ka alag batch)</h3><table class="tbl"><tr><th>Batch No</th><th class="num">Qty</th><th class="num">Cost</th><th>Date</th><th>Ref</th><th>MFG</th><th>Expiry</th></tr>'+p.batches.map(b=>'<tr><td>'+esc(b.batchNo||"—")+'</td><td class="num">'+fmtNum(b.qty)+'</td><td class="num">'+fmt(b.cost)+'</td><td>'+fmtDate(b.date)+'</td><td>'+esc(b.ref||"")+'</td><td>'+esc(b.mfg||"—")+'</td><td>'+esc(b.expiry||"—")+'</td></tr>').join("")+'</table>':"")+
```
NEW:
```js
  (p.batches&&p.batches.length?'<h3>Batches (har purchase ka alag batch)</h3><table class="tbl"><tr><th>Batch No</th><th class="num">Qty</th><th>Warehouse</th><th class="num">Cost</th><th>Date</th><th>Ref</th><th>MFG</th><th>Expiry</th></tr>'+p.batches.map(b=>'<tr><td>'+esc(b.batchNo||"—")+'</td><td class="num">'+fmtNum(b.qty)+'</td><td>'+esc(wh_warehouseName(b.warehouseId))+'</td><td class="num">'+fmt(b.cost)+'</td><td>'+fmtDate(b.date)+'</td><td>'+esc(b.ref||"")+'</td><td>'+esc(b.mfg||"—")+'</td><td>'+esc(b.expiry||"—")+wh_expiryBadge(b)+'</td></tr>').join("")+'</table>':"")+
```

### E15a — `openProduct()`: Company + Priority fields (after Manufacturer)
OLD:
```js
    <div><label>Manufacturer / Brand (Supplier)</label><input id="f-mfg" list="f-suplist" value="${esc(p.manufacturer)}" placeholder="e.g. Fauji Fertilizer"><datalist id="f-suplist">${DB.suppliers.map(s=>'<option value="'+esc(s.name)+'">').join("")}</datalist></div>
```
NEW:
```js
    <div><label>Manufacturer / Brand (Supplier)</label><input id="f-mfg" list="f-suplist" value="${esc(p.manufacturer)}" placeholder="e.g. Fauji Fertilizer"><datalist id="f-suplist">${DB.suppliers.map(s=>'<option value="'+esc(s.name)+'">').join("")}</datalist></div>
    <div><label>Company (master se)</label><select id="f-company">${wh_companyOptionsHTML(p.companyId)}</select></div>
    <div><label>Stock Priority</label><select id="f-priority">${wh_priorityOptionsHTML(p.priority)}</select></div>
```

### E15b — `openProduct()`: batches label FIFO → FEFO (cosmetic, recommended)
OLD:
```js
  ${id?'<div class="mt"><label>Stock Batches — FIFO (sab se purani batch pehle bikegi)</label>
```
NEW:
```js
  ${id?'<div class="mt"><label>Stock Batches — FEFO (pehle expire hone wali batch pehle bikegi)</label>
```

### E15c — `saveProduct()`: save companyId + priority
OLD:
```js
  const data={name:name, sku:g("f-sku"), category:g("f-cat")||"General", manufacturer:g("f-mfg"), unit:document.getElementById("f-unit").value,
```
NEW:
```js
  const data={name:name, sku:g("f-sku"), category:g("f-cat")||"General", manufacturer:g("f-mfg"), unit:document.getElementById("f-unit").value,
    companyId:document.getElementById("f-company").value||"", priority:document.getElementById("f-priority").value||"medium",
```

### E15d — `fifoBatchesLine()`: warehouse + expiry badge per batch
OLD:
```js
  return p.batches.map((b,i)=>'<div class="small">Batch '+(i+1)+': <b>'+fmtNum(b.qty)+'</b> '+esc(p.unit||"")+' @ '+fmt(b.cost)+' <span style="opacity:.65">'+esc(b.date||"")+(b.ref?' \u2022 '+esc(b.ref):"")+(b.expiry?' \u2022 Exp: '+esc(b.expiry):"")+'</span></div>').join("");
```
NEW:
```js
  return p.batches.map((b,i)=>'<div class="small">Batch '+(i+1)+': <b>'+fmtNum(b.qty)+'</b> '+esc(p.unit||"")+' @ '+fmt(b.cost)+' <span style="opacity:.65">'+esc(b.date||"")+(b.ref?' \u2022 '+esc(b.ref):"")+(b.expiry?' \u2022 Exp: '+esc(b.expiry):"")+' \u2022 '+esc(wh_warehouseName(b.warehouseId))+'</span>'+wh_expiryBadge(b)+'</div>').join("");
```

---

## 7. Navigation + view registration

One sidebar entry — **Warehouse** — with six tabs inside it (Warehouses /
Stock Transfer / Priority Stock / Min Stock Query / Companies / Company
Reports). Staff may VIEW it (same pattern as Inventory); all CRUD + transfer
actions are admin-gated inside the module. Do NOT add `warehouse` to the
admin-only lists in `showView`/`buildNav`.

### E16a — `NAV` array (after the Inventory entry)
OLD:
```js
  {id:"inventory", label:"Inventory", ic:"\uD83D\uDCE6"},
```
NEW:
```js
  {id:"inventory", label:"Inventory", ic:"\uD83D\uDCE6"},
  {id:"warehouse", label:"Warehouse", ic:"\uD83C\uDFEC"},
```
(The static sidebar HTML in the page body is rebuilt by `buildNav()` at
login — no edit needed there.)

### E16b — `showView()` titles
OLD:
```js
  const titles = {dashboard:"Dashboard", newsale:"New Sale", parked:"Parked Sales", sales:"Sales", accounts:"Accounts (Khata)", inventory:"Inventory", purchases:"Purchases", suppliers:"Suppliers", payments:"Payments", reports:"Reports", logs:"Logs", settings:"Settings", holds:"Hold Customer Stock", templedger:"Temp Ledger"};
```
NEW:
```js
  const titles = {dashboard:"Dashboard", newsale:"New Sale", parked:"Parked Sales", sales:"Sales", accounts:"Accounts (Khata)", inventory:"Inventory", warehouse:"Warehouse & Stock", purchases:"Purchases", suppliers:"Suppliers", payments:"Payments", reports:"Reports", logs:"Logs", settings:"Settings", holds:"Hold Customer Stock", templedger:"Temp Ledger"};
```

### E16c — `render()` view map
OLD:
```js
  const V = {dashboard:vDashboard, newsale:vNewSale, parked:vParked, sales:vSales, accounts:vAccounts,
             inventory:vInventory, purchases:vPurchases, suppliers:vSuppliers, payments:vPayments, reports:vReports,
             logs:vLogs, settings:vSettings, holds:vHolds, templedger:vTempLedger};
```
NEW:
```js
  const V = {dashboard:vDashboard, newsale:vNewSale, parked:vParked, sales:vSales, accounts:vAccounts,
             inventory:vInventory, warehouse:wh_vWarehouse, purchases:vPurchases, suppliers:vSuppliers, payments:vPayments, reports:vReports,
             logs:vLogs, settings:vSettings, holds:vHolds, templedger:vTempLedger};
```

### E16d — `MAIN_VIEWS` (quick-action bar)
OLD:
```js
const MAIN_VIEWS = ["dashboard","parked","payments","sales","holds","templedger","accounts","inventory","purchases","suppliers","reports","logs","settings"];
```
NEW:
```js
const MAIN_VIEWS = ["dashboard","parked","payments","sales","holds","templedger","accounts","inventory","warehouse","purchases","suppliers","reports","logs","settings"];
```

---

## 8. Settings, CSS, shortcuts

### Settings
- `DB.settings.warehouse.expiryWarnDays` (default 30, range 1–365) — seeded
  in E1a/E2d. It is edited from the module's own **Warehouse Settings** card
  at the bottom of the Warehouses tab (`wh_saveWhSettings()`).
- **No `vSettings()` edit is needed.**

### CSS
No new CSS is required — the module reuses the existing classes (`.card`,
`.tbl`, `.btn*`, `.badge`/`.b-*`, `.stat`, `.grid2`, `.grid4`, `.tabs`,
`.toolbar`, `.row`, `.empty`, `.small`, `.muted`, `.low`) and the existing
theme variables (`--green`, `--green-d`, `--amber`, `--red`, `--blue`,
`--line`). Warehouse cards use one inline bordered-div style.

### Keyboard shortcuts
None added. All lists have search inputs; the transfer/priority/min-stock
forms are standard inputs and buttons (Tab/Enter friendly, same as the
rest of the app).

---

## 9. OPTIONAL — E18: choose the warehouse when receiving a purchase

By default every received batch lands in **Shop** (`wh-shop`) and can be
moved with Stock Transfer afterwards. If Akbar wants receiving straight
into the Godown, apply these three edits (all backward compatible —
`applyPurchaseStock`'s 3rd parameter is optional).

### E18a — `receivePurchase()` modal: warehouse select
OLD:
```js
  openModal("Receive Stock — "+esc(o.supplier),
  '<p class="mb small">Jitna maal receive hua uski qty likhein. Baqi baad me receive ho sakta hai.</p>'+
```
NEW:
```js
  openModal("Receive Stock — "+esc(o.supplier),
  '<p class="mb small">Jitna maal receive hua uski qty likhein. Baqi baad me receive ho sakta hai.</p>'+
  '<p class="mb"><label>Receive into warehouse</label><select id="rc-wh">'+wh_warehouseOptionsHTML("wh-shop")+'</select></p>'+
```

### E18b — `doReceive()`: pass the chosen warehouse
OLD:
```js
  const any=applyPurchaseStock(o, i=>{ const el=document.getElementById("rc-"+i); return el?el.value:0; });
```
NEW:
```js
  const whEl=document.getElementById("rc-wh"); const any=applyPurchaseStock(o, i=>{ const el=document.getElementById("rc-"+i); return el?el.value:0; }, whEl?whEl.value:"wh-shop");
```

### E18c — `applyPurchaseStock()`: warehouse parameter + new-product defaults
OLD:
```js
function applyPurchaseStock(o, qtyFor){
```
NEW:
```js
function applyPurchaseStock(o, qtyFor, warehouseId){
```
OLD:
```js
    if(p){ const nb=addBatch(p, q, effCost, bref, o.date||todayStr(), {batchNo:it.batchNo||"", mfg:it.mfg||"", expiry:it.exp||""}); if(nb) it.batchIds=(it.batchIds||[]).concat([{bid:nb.id, qty:q}]); }
```
NEW:
```js
    if(p){ const nb=addBatch(p, q, effCost, bref, o.date||todayStr(), {batchNo:it.batchNo||"", mfg:it.mfg||"", expiry:it.exp||"", warehouseId:warehouseId||"wh-shop"}); if(nb) it.batchIds=(it.batchIds||[]).concat([{bid:nb.id, qty:q}]); }
```
OLD:
```js
    else{ const np={id:uid("prd"), ts:Date.now(), name:it.name, sku:"SKU-"+Math.floor(100000+Math.random()*900000), category:"General", manufacturer:o.supplier||"", unit:it.unit, cost:effCost, price:effCost, stock:0, batches:[], alertQty:5, batchNo:"", mfg:"", exp:"", notes:"From purchase "+fmtDate(o.date)}; DB.products.unshift(np); const nb=addBatch(np, q, effCost, bref, o.date||todayStr(), {batchNo:it.batchNo||"", mfg:it.mfg||"", expiry:it.exp||""}); if(nb) it.batchIds=[{bid:nb.id, qty:q}]; }
```
NEW:
```js
    else{ const np={id:uid("prd"), ts:Date.now(), name:it.name, sku:"SKU-"+Math.floor(100000+Math.random()*900000), category:"General", manufacturer:o.supplier||"", unit:it.unit, cost:effCost, price:effCost, stock:0, batches:[], alertQty:5, priority:"medium", companyId:"", batchNo:"", mfg:"", exp:"", notes:"From purchase "+fmtDate(o.date)}; DB.products.unshift(np); const nb=addBatch(np, q, effCost, bref, o.date||todayStr(), {batchNo:it.batchNo||"", mfg:it.mfg||"", expiry:it.exp||"", warehouseId:warehouseId||"wh-shop"}); if(nb) it.batchIds=[{bid:nb.id, qty:q}]; }
```
Note: `savePurchase()`'s Receive-Now path calls `applyPurchaseStock(o, ()=>Infinity)`
without a warehouse, so it still lands in Shop — by design (receive-now has
no warehouse picker in the purchase form; transfer after if needed).

---

## 10. Tests

`modules/warehouse.test.js` — standalone jsdom harness, runnable now:
```
cd saas-app && npm install            # jsdom is a devDependency
node modules/warehouse.test.js        # 27/27 passing (18 Nov 2026)
```
It loads `pos-base.html`, evals `warehouse.js`, then applies an
**integration shim** (the exact E1/E2 seed+migrate, E8 FEFO delegation and
E9 sellable `availStock` from this spec) so it tests the post-integration
app. If the shim and this spec drift, the tests fail loudly.

**Merging into `test-frontend.js`:** copy the `test("...")` bodies and the
fixture block into the existing async IIFE (after the admin-login step).
Drop the shim block — the real integration is present there — but keep the
local `test()`/`assert`/`eq` runner defined at the top of the appended
block, and keep the `dPlus()` helper (fixtures use expiry dates relative
to the real today). All fixture data uses obviously fake names.

Coverage: warehouse CRUD + guards (Shop, busy warehouse), transfer math +
over-transfer/same-warehouse/inactive blocks + expired quarantine, FEFO
order (earliest expiry first, no-expiry last), expired skip, hand-picked
batch (sellable + expired fallback), adjustment write-off, expired-batch
block + `availStock`, batch-options disabled state, priority default +
report, min-stock query + sort, company CRUD + link + manufacturer
fallback + auto-link + delete-unlink, register math, company expiry view,
per-warehouse sums, all six tabs render.

---

## 11. Design decisions (why it is built this way)

1. **Warehouse is a per-batch attribute.** Product stock stays the sum of
   all batches, so `syncStockFromBatches()` — the heart of stock math — is
   untouched. Per-warehouse stock is computed, never stored (no stale sums).
2. **FEFO sells across ALL warehouses**, earliest expiry first (ties:
   Shop first, then oldest date). A small shop fetches godown stock to the
   counter; transfer is for location accounting, not a sales gate. (Open
   question Q1 below if Akbar wants Shop-only selling.)
3. **Expired = expiry date < today.** A batch expiring TODAY is still
   sellable (same rule as the existing `expiryAlertList` day math).
4. **No-expiry batches consume last** in FEFO — dated stock is always more
   urgent than undated stock.
5. **Transfers split batches** (source shrinks, new batch in destination
   with same cost/expiry/batchNo) instead of merging — the audit trail
   stays readable and the transfer log points at real batches.
6. **Expired batches MAY be transferred** (quarantine / supplier return)
   with a visible warning — but they can never be sold afterwards.
7. **Shop can never be deactivated or deleted** (it is the counter);
   default warehouses can never be deleted. Any warehouse with live
   batches or transfer history cannot be deleted — deactivate it instead.
8. **Companies ≠ Suppliers.** Company = manufacturer/brand (FFC, Engro);
   Supplier = the party you buy from. Products link via `companyId`;
   `manufacturer` text stays as fallback everywhere (register, expiry,
   inventory search).
9. **Register opening is derived** (`current + sold − purchased`) because
   opening stock is not stored separately; stock adjustments fold into the
   derived figure. The view carries a footnote saying so.
10. **Staff can view Warehouse screens** (same as Inventory); warehouse /
    company CRUD and transfers are Admin-only.
11. **Module owns its own settings card** (expiry warning days) so no
    `vSettings()` edit is needed.
12. **`doAdjust` write-offs include expired stock** — otherwise expired
    stock could never be zeroed out of the books.

## 12. Known limitations

- **Transfer + purchase return:** a transfer splits a batch, but the
  purchase item's `batchIds` keep pointing at the original batch with the
  original qty. `doPurchaseReturn` clamps every take to
  `min(batch qty, bi.qty)` and pre-checks availability (verified in
  source), so nothing breaks — but stock that was transferred away cannot
  be returned through that purchase link. Transfer it back first.
- **Hold pickup:** `doPickHold` consumes via `consumeFIFO` (now FEFO)
  with no pre-validation (pre-existing pattern). If held stock expired
  while on hold, the sale is created with fewer batches than qty and the
  item cost falls back to the product cost. A pre-pickup sellable check
  is a recommended follow-up, out of this workstream's scope.
- **Edit-sale reversal** adds the old item qty back to `availStock`
  regardless of expiry (pre-existing); FEFO re-checks expiry when the
  edited bill is re-consumed, so no expired stock can leak into the new
  sale.
- **CSV import/export** does not include warehouse / priority / company
  columns yet (future enhancement; `migrateDB` defaults cover imports).
- **Sheet pretty-tabs** do not render the new collections (Apps Script
  untouched by design); the data itself syncs via whole-DB push/pull.

## 13. Open questions (for Akbar / parent agent)

1. **Shop-only selling?** FEFO currently sells from any warehouse. Should
   the counter sell Shop stock only, forcing a transfer first when Shop
   is empty? (Needs a decision before any change — it alters daily use.)
2. **E18 (receive-into-warehouse)?** Optional as specified — include it
   in this release or keep receive-to-Shop + transfer?
3. **Expiry warning default:** 30 days (matches the existing dashboard
   card). Dynamic One uses 45 days (configurable 60/90). Ours is
   configurable 1–365 from the Warehouses tab — is 30 the right default?
4. **Company types/categories** follow the comparison doc
   (multinational/national/local; fertilizer/pesticide/seed/other). Any
   more types needed (e.g. distributor, importer)?

## 14. Integrator verification checklist

- [ ] `warehouse.js` inlined before the boot section; `node --check` clean.
- [ ] All E1–E17 edits applied in order; E18 only if Q2 says yes.
- [ ] `node modules/warehouse.test.js` → 27/27 (re-run after integration).
- [ ] `node test-frontend.js` still passes after merging the tests.
- [ ] Click-through: Warehouse nav → all 6 tabs render; add warehouse;
      transfer 1 unit shop→godown and back; new sale with an expiring
      product shows FEFO order + expiry in the batch dropdown; an expired
      batch cannot be picked or sold; inventory shows priority + per-
      warehouse stock; product form saves company + priority.
- [ ] Restore an old backup (pre-warehouse) and confirm `migrateDB`
      seeds Shop/Godown, stamps batches `wh-shop`, and defaults priority
      to medium with no data loss.
