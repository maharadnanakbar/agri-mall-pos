/* ================= WS1 — Warehouse & Inventory module =================
   Agri Mall POS SaaS — licensed POS for pesticide / seed / fertilizer shops.
   Features: multi-warehouse stock, stock transfer, FEFO expiry-aware selling,
   expired-batch block at the counter, priority stock, company-wise stock
   register + expiry view, manual minimum-stock query, company master.

   CONTRACT (modules/README.md): every new global is wh_-prefixed. This file
   is INLINED into pos-base.html by the integrator (end of main <script>,
   before the boot section). It uses the existing globals: DB, saveDB(),
   render(), toast(), go(), esc(), fmt(), fmtNum(), fmtDate(), todayStr(),
   uid(), log(), isAdmin(), session, prodById(), ensureBatches(),
   syncStockFromBatches(), recordDelete(), openModal(), closeModal(),
   doPrint(), normName(), maskAmt(), keepSearchFocus().

   Surgical edits to existing functions (consumeFIFO -> FEFO, saveSale
   validation, batch selector, availStock, inventory/product form) live in
   warehouse.INTEGRATION.md — NOT in this file.

   Design decisions (see INTEGRATION.md for the full list):
   - Product stock is STILL the sum of all batches (syncStockFromBatches
     untouched); warehouse is a per-batch attribute (batch.warehouseId).
   - FEFO consumes earliest-expiring sellable batch first, across ALL
     warehouses (a small shop fetches godown stock to the counter); UNDATED
     batches come before dated ones, oldest batch date first (v1.3.1 — undated
     = old/unknown stock, clear it first; selling a cheap new dated batch
     while old expensive undated stock sits overstated profit on KAALI,
     INV-20261202-0002). Dated batches keep expiry protection among
     themselves; ties break Shop-first, then oldest date.
   - Expired batches are never sellable: FEFO skips them, availStock
     excludes them (surgical edit), the batch selector disables them, and
     saveSale refuses them (surgical edit).
   - Stock in a DEACTIVATED warehouse is FROZEN (v1.3.1, M-S18): it is not
     sellable and FEFO never consumes it, so counter totals reconcile with
     the warehouse matrix (which only shows active warehouses). Reactivate
     the warehouse to unfreeze its stock.
   - Transfers split a batch: the source batch shrinks, a NEW batch with the
     same cost/expiry/batchNo is created in the destination warehouse.
   - Warehouse "Shop" (wh-shop) can never be deactivated or deleted — it is
     the counter. Default warehouses can never be deleted.
   - Companies are the MANUFACTURER master (brand), separate from Suppliers
     (the party you buy from). product.companyId links; manufacturer text
     stays as fallback everywhere.
   ======================================================================= */

/* ---------------- constants & view state ---------------- */
var wh_SHOP_ID = "wh-shop";
var wh_GODOWN_ID = "wh-godown";
var wh_PRIORITIES = ["high", "medium", "low"];
var wh_COMPANY_TYPES = ["multinational", "national", "local"];
var wh_COMPANY_CATEGORIES = ["fertilizer", "pesticide", "seed", "other"];
var wh_WAREHOUSE_TYPES = ["shop", "warehouse", "godown"];

var wh_tab = "warehouses";   // warehouses | transfers | priority | minstock | companies | reports
var wh_wq = "";              // warehouse matrix search
var wh_q = "";               // companies-tab product search
var wh_priQ = "";            // priority-stock search
var wh_minQ = "";            // minimum-stock query search
var wh_regQ = "";            // company-wise register search
var wh_minQty = 20;          // manual minimum-stock query threshold
var wh_compSel = "";         // companies-tab filter: company id ("" = all)
var wh_compType = "all";     // companies-tab filter: company type
var wh_compCat = "all";      // companies-tab filter: company category
var wh_trPid = "", wh_trBid = "", wh_trTo = "", wh_trQty = "", wh_trNote = ""; // transfer form state

/* ---------------- expiry helpers ---------------- */
function wh_daysToExpiry(exp){
  if(!exp) return null;
  var t = new Date(todayStr()+"T00:00:00").getTime();
  var e = new Date(exp+"T00:00:00").getTime();
  if(isNaN(e)) return null;
  return Math.round((e-t)/86400000);
}
function wh_isExpired(b){ var d=wh_daysToExpiry(b&&b.expiry); return d!==null && d<0; }
function wh_isNearExpiry(b){
  var d=wh_daysToExpiry(b&&b.expiry);
  return d!==null && d>=0 && d<=wh_expiryWarnDays();
}
function wh_expiryWarnDays(){
  var w = (DB.settings && DB.settings.warehouse && DB.settings.warehouse.expiryWarnDays);
  w = Number(w);
  return (w>0) ? Math.round(w) : 30;
}
function wh_expiryBadge(b){
  var d=wh_daysToExpiry(b&&b.expiry);
  if(d===null) return "";
  if(d<0) return ' <span class="badge b-red">EXPIRED '+Math.abs(d)+'d ago</span>';
  if(d<=wh_expiryWarnDays()) return ' <span class="badge b-amber">'+d+'d left</span>';
  return "";
}

/* ---------------- collections (defensive ensure) ----------------
   The integrator seeds these in seedDB()/migrateDB(); these guards keep
   the module safe if it ever runs against a DB without them. They do NOT
   save — persistence is migrateDB/saveDB's job. */
function wh_ensureWarehouses(){
  if(!DB.warehouses) DB.warehouses=[];
  var has=function(id){ return DB.warehouses.some(function(w){ return w.id===id; }); };
  if(!has(wh_SHOP_ID)) DB.warehouses.unshift({id:wh_SHOP_ID, name:"Shop", type:"shop", address:"", active:true, ts:Date.now()});
  if(!has(wh_GODOWN_ID)) DB.warehouses.push({id:wh_GODOWN_ID, name:"Godown", type:"godown", address:"", active:true, ts:Date.now()});
}
function wh_ensureCollections(){
  if(!DB.warehouses) DB.warehouses=[];
  if(!DB.companies) DB.companies=[];
  if(!DB.stockTransfers) DB.stockTransfers=[];
  wh_ensureWarehouses();
}

/* ---------------- warehouses ---------------- */
function wh_warehouses(){ wh_ensureCollections(); return DB.warehouses; }
function wh_warehouseById(id){ return (DB.warehouses||[]).find(function(w){ return w.id===id; }) || null; }
function wh_warehouseName(id){ var w=wh_warehouseById(id); return w ? w.name : "—"; }
/* M-S18 "stock frozen" rule (v1.3.1): stock sitting in a DEACTIVATED
   warehouse is frozen — not sellable (wh_sellableQty) and never consumed
   by FEFO, so counter totals reconcile with the warehouse matrix (which
   only shows active warehouses). Reactivate the warehouse to unfreeze.
   A batch whose warehouse record is missing is treated as active — never
   freeze stock we cannot attribute to a deactivation. */
function wh_warehouseActive(wid){
  var w = wh_warehouseById(wid);
  return !w || w.active !== false;
}
function wh_activeWarehouses(){ return wh_warehouses().filter(function(w){ return w.active!==false; }); }
function wh_warehouseOptionsHTML(cur, excludeId){
  return wh_activeWarehouses().filter(function(w){ return w.id!==excludeId; }).map(function(w){
    return '<option value="'+w.id+'"'+(w.id===cur?' selected':'')+'>'+esc(w.name)+' ('+esc(w.type)+')</option>';
  }).join("");
}
function wh_batchWarehouse(b){ return (b && b.warehouseId) || wh_SHOP_ID; }
function wh_stockByWarehouse(p){
  var m={};
  (p.batches||[]).forEach(function(b){ var w=wh_batchWarehouse(b); m[w]=(m[w]||0)+(Number(b.qty)||0); });
  Object.keys(m).forEach(function(k){ m[k]=Math.round(m[k]*100)/100; });
  return m;
}
function wh_stockInWarehouse(p, wid){
  var q=0;
  (p.batches||[]).forEach(function(b){ if(wh_batchWarehouse(b)===wid) q+=(Number(b.qty)||0); });
  return Math.round(q*100)/100;
}
function wh_sellableQty(p){
  var q=0;
  (p.batches||[]).forEach(function(b){ if(!wh_isExpired(b) && wh_warehouseActive(wh_batchWarehouse(b))) q+=(Number(b.qty)||0); });
  return Math.round(q*100)/100;
}
function wh_expiredQty(p){
  var q=0;
  (p.batches||[]).forEach(function(b){ if(wh_isExpired(b)) q+=(Number(b.qty)||0); });
  return Math.round(q*100)/100;
}
function wh_warehouseStats(wid){
  var prods=0, qty=0, val=0;
  DB.products.forEach(function(p){
    var q=wh_stockInWarehouse(p, wid);
    if(q>1e-9){ prods++; qty+=q;
      /* v1.3.5: value is warehouse ki batches ki asal cost se — product ki
         weighted avg cost se dono warehouses ki value barabar ho jati thi. */
      (p.batches||[]).forEach(function(b){ if(wh_batchWarehouse(b)===wid) val+=(Number(b.qty)||0)*(Number(b.cost)||0); }); }
  });
  return {products:prods, qty:Math.round(qty*100)/100, value:Math.round(val)};
}
/* M-S18: a warehouse whose stock is still on hand cannot be deleted merely
   because its transfers are old history — but a warehouse whose stock has
   all moved out (and been sold/consumed) CAN. So a transfer only blocks
   deletion of its DESTINATION warehouse, and only while the destination
   batch it created still exists with qty > 0. Transfers out of a warehouse
   never block it (any stock left behind is already counted in `batches`).
   Legacy transfer records (no destBatchId, pre-v1.3.1) still count
   conservatively for their destination warehouse. */
function wh_transferStillHoldsStock(t){
  if(!t) return false;
  if(!t.destBatchId) return true; // legacy record: conservative — still counts
  var p = prodById(t.productId); if(!p) return false;
  var b = (p.batches||[]).find(function(x){ return x.id===t.destBatchId; });
  return !!(b && (Number(b.qty)||0) > 1e-9);
}
function wh_warehouseInUse(wid){
  var batches=0, transfers=0;
  DB.products.forEach(function(p){ (p.batches||[]).forEach(function(b){ if(wh_batchWarehouse(b)===wid && (Number(b.qty)||0)>1e-9) batches++; }); });
  (DB.stockTransfers||[]).forEach(function(t){ if(t.toWarehouseId===wid && wh_transferStillHoldsStock(t)) transfers++; });
  return {batches:batches, transfers:transfers};
}
function wh_expiredStockList(){
  return DB.products.map(function(p){ return {p:p, qty:wh_expiredQty(p)}; })
    .filter(function(x){ return x.qty>1e-9; })
    .sort(function(a,b){ return b.qty-a.qty; });
}
function wh_nearExpiryCount(){
  var n=0;
  DB.products.forEach(function(p){ (p.batches||[]).forEach(function(b){ if((Number(b.qty)||0)>0 && wh_isNearExpiry(b)) n++; }); });
  return n;
}

/* ---------------- FEFO engine ----------------
   Order (v1.3.1 — KAALI case, INV-20261202-0002): UNDATED batches first,
   oldest batch date first, THEN dated batches by earliest expiry.
   Undated = old/unknown stock: clear it before newer dated stock, or the
   counter sells a cheap new batch while old expensive stock sits and the
   recorded cost (hence profit) is wrong. Dated batches keep expiry
   protection among themselves. Ties: Shop warehouse first, then oldest
   date, then id.
   Same signature + same return shape as consumeFIFO ({bid, qty, cost, date})
   so the surgical edit is a one-line delegation. opts.includeExpired=true
   is ONLY for write-offs (stock adjustment down) — never for sales.
   Stock in a DEACTIVATED warehouse is frozen (M-S18) and never consumed
   here, write-off path included — reactivate the warehouse first. */
function wh_fefoSort(a, b){
  var ae=a.expiry||"", be=b.expiry||"";
  if(!ae && be) return -1;   // undated before dated (old/unknown stock first)
  if(ae && !be) return 1;
  if(!ae && !be){
    var ad0=a.date||"", bd0=b.date||"";
    if(ad0!==bd0) return ad0<bd0 ? -1 : 1; // both undated: oldest batch date first
  } else if(ae!==be) return ae<be ? -1 : 1; // both dated: earliest expiry first
  var aw=wh_batchWarehouse(a)===wh_SHOP_ID?0:1, bw=wh_batchWarehouse(b)===wh_SHOP_ID?0:1;
  if(aw!==bw) return aw-bw;  // same expiry (or both undated): Shop counter first
  var ad=a.date||"", bd=b.date||"";
  if(ad!==bd) return ad<bd ? -1 : 1;
  return (a.id||"")<(b.id||"") ? -1 : 1;
}
function wh_consumeFEFO(p, qty, preferBid, opts){
  ensureBatches(p);
  opts = opts || {};
  var includeExpired = !!opts.includeExpired;
  var includeInactive = !!opts.includeInactive;
  var rem = Math.round(Number(qty)*100)/100;
  var used = [];
  var eligible = (p.batches||[]).filter(function(b){
    return (Number(b.qty)||0) > 1e-9 && (includeExpired || !wh_isExpired(b)) && (includeInactive || wh_warehouseActive(wh_batchWarehouse(b)));
  });
  eligible.sort(wh_fefoSort);
  var takeFrom=function(b){
    if(rem<=1e-9) return;
    var take=Math.min(Number(b.qty)||0, rem);
    if(take>1e-9){ b.qty=Math.round((b.qty-take)*100)/100; used.push({bid:b.id, qty:take, cost:b.cost, date:b.date}); rem=Math.round((rem-take)*100)/100; }
  };
  if(preferBid){
    // An expired hand-picked batch is NOT in `eligible`, so it is skipped
    // and FEFO takes over — the sale screen blocks this earlier with a
    // clear message (wh_expiredBatchError in saveSale).
    var pref=eligible.find(function(b){ return b.id===preferBid; });
    if(pref) takeFrom(pref);
  }
  for(var i=0;i<eligible.length;i++){ if(rem<=1e-9) break; takeFrom(eligible[i]); }
  /* v1.3.6: zero-qty batch DELETE nahi karte — batch gayab ho to sync merge
     doosri device/server copy se purani qty wali batch wapas le aata hai aur
     bika hua stock resurrect ho jata hai (Vertex 5 bike, stock 2 reh gaya).
     Zero batch record rehta hai; sellable/display qty>0 par filter karte hain. */
  syncStockFromBatches(p);
  return used;
}
/* Counter block: returns an error message if the cashier hand-picked an
   expired batch, else "". Called from saveSale (surgical edit E10). */
function wh_expiredBatchError(p, batchSel){
  if(!p || !batchSel) return "";
  var b=(p.batches||[]).find(function(x){ return x.id===batchSel; });
  if(!b) return "";
  if(wh_isExpired(b)) return "Expired batch se sale nahi ho sakti: "+p.name+" (batch "+(b.batchNo||b.ref||"")+" — expiry "+fmtDate(b.expiry)+"). Doosri batch chunein ya Auto (FEFO) rakhein.";
  return "";
}
/* Full pre-save check for a draft's items (used by tests; saveSale uses the
   loop-integrated check so edit-sale reversal still works). */
function wh_validateSaleBatches(items){
  for(var i=0;i<(items||[]).length;i++){
    var it=items[i]; var p=prodById(it.pid); if(!p) continue;
    var be=wh_expiredBatchError(p, it.batchSel);
    if(be) return {ok:false, msg:be};
    var sell=wh_sellableQty(p);
    if(Number(it.qty) > sell+1e-9) return {ok:false, msg:"Sellable stock kam hai: "+p.name+" (sirf "+fmtNum(sell)+" "+(p.unit||"")+" bechne laiq — baqi expired hai)."};
  }
  return {ok:true, msg:""};
}

/* ---------------- stock transfer ----------------
   Moves qty of ONE batch from one warehouse to another. The source batch
   shrinks; a NEW batch (same cost/expiry/batchNo/mfg) is created in the
   destination. Total product stock does not change. Never over-transfers:
   qty must be > 0 and <= source batch qty. Pure logic — the Transfers tab
   calls it via wh_doTransfer(). */
/* M-M6 (v1.3.1): when stock moves between batches, the originating
   purchase item's batchIds linkage must move with it, or purchase
   return/delete stays blocked at the source qty. Moves up to `qty` of the
   linkage from fromBid to toBid (across every purchase item that references
   the batch — normally one). Zero-qty entries are dropped; the purchase
   ts is bumped so the change syncs. No-op when no purchase references
   the batch (e.g. opening-balance batches). */
function wh_movePurchaseBatchRef(productId, fromBid, toBid, qty){
  if(!fromBid || !toBid || fromBid===toBid) return false;
  var rem = Math.round(Number(qty)*100)/100;
  if(!(rem>0)) return false;
  var moved = false;
  var purs = DB.purchases||[];
  for(var i=0;i<purs.length && rem>1e-9;i++){
    var o=purs[i];
    var items=o.items||[];
    for(var j=0;j<items.length && rem>1e-9;j++){
      var it=items[j];
      var ids=it.batchIds||[];
      var src=null;
      for(var k=0;k<ids.length;k++){ if(ids[k].bid===fromBid){ src=ids[k]; break; } }
      if(!src) continue;
      var take=Math.min(Number(src.qty)||0, rem);
      if(take<=1e-9) continue;
      src.qty=Math.round((Number(src.qty)-take)*100)/100;
      var dst=null;
      for(var m=0;m<ids.length;m++){ if(ids[m].bid===toBid){ dst=ids[m]; break; } }
      if(dst) dst.qty=Math.round((Number(dst.qty)+take)*100)/100;
      else ids.push({bid:toBid, qty:take});
      it.batchIds=ids.filter(function(x){ return (Number(x.qty)||0)>1e-9; });
      o.ts=Date.now();
      rem=Math.round((rem-take)*100)/100;
      moved=true;
    }
  }
  return moved;
}
function wh_transferStock(productId, batchId, fromWid, toWid, qty, note){
  /* M-G9 (v1.3.1): defence in depth — this helper is called by the gated
     wh_doTransfer, but it is itself a global that moves stock, writes a
     transfer record and saveDB()s, so it carries its own billing + admin
     gates. A console call without an active licence or admin role is
     refused before any mutation. */
  if(typeof License!=="undefined" && !License.requireBilling()) return {ok:false, msg:"License active nahi hai — billing band hai."};
  if(typeof isAdmin==="function" && !isAdmin()) return {ok:false, msg:"Sirf Admin stock transfer kar sakta hai."};
  var p=prodById(productId);
  if(!p) return {ok:false, msg:"Product nahi mila."};
  if(typeof usr_lockCheck==="function" && !usr_lockCheck(p, "product")) return {ok:false, msg:"Product lock hai."};
  var b=(p.batches||[]).find(function(x){ return x.id===batchId; });
  if(!b) return {ok:false, msg:"Batch nahi mila."};
  if(wh_batchWarehouse(b)!==fromWid) return {ok:false, msg:"Ye batch is warehouse mein nahi hai."};
  if(!toWid || fromWid===toWid) return {ok:false, msg:"From aur To warehouse alag hon."};
  var dest=wh_warehouseById(toWid);
  if(!dest) return {ok:false, msg:"Manzil warehouse nahi mila."};
  if(dest.active===false) return {ok:false, msg:"Manzil warehouse deactivate hai — pehle activate karein."};
  qty=Math.round(Number(qty)*100)/100;
  if(!(qty>0)) return {ok:false, msg:"Qty 0 se zyada likhein."};
  if(qty > (Number(b.qty)||0)+1e-9) return {ok:false, msg:"Itna stock is batch mein nahi hai (sirf "+fmtNum(b.qty)+" "+(p.unit||"")+" hai)."};
  // Expired batches MAY be transferred (e.g. godown mein quarantine ya
  // supplier return ke liye) — the form shows a warning; FEFO still never
  // sells them.
  b.qty=Math.round(((Number(b.qty)||0)-qty)*100)/100;
  var nb={id:uid("bt"), qty:qty, origQty:qty, cost:Number(b.cost)||0, date:b.date||todayStr(),
    ref:"transfer from "+wh_warehouseName(fromWid), expiry:b.expiry||"", batchNo:b.batchNo||"",
    mfg:b.mfg||"", warehouseId:toWid};
  p.batches.push(nb);
  /* v1.3.6: zero-qty batch rakhein (sync resurrection rokne ke liye). */
  p.batches.sort(function(x,y){ return (x.date||"")<(y.date||"")?-1:((x.date||"")>(y.date||"")?1:0); });
  syncStockFromBatches(p); // bumps p.ts, recomputes stock + weighted cost
  wh_movePurchaseBatchRef(p.id, b.id, nb.id, qty); // M-M6: purchase batchIds move with the stock
  wh_ensureCollections();
  var tr={id:uid("trf"), date:todayStr(), ts:Date.now(), productId:p.id, productName:p.name,
    batchId:b.id, batchNo:b.batchNo||"", destBatchId:nb.id, fromWarehouseId:fromWid, toWarehouseId:toWid,
    qty:qty, unit:p.unit||"", cost:Number(b.cost)||0, note:(note||"").trim(),
    by:(session&&session.name)?(session.name+" ("+session.role+")"):(session&&session.role)||""};
  DB.stockTransfers.unshift(tr);
  log("Stock transfer", p.name+" "+fmtNum(qty)+" "+wh_warehouseName(fromWid)+" → "+wh_warehouseName(toWid));
  saveDB();
  return {ok:true, msg:"", transfer:tr};
}
/* Reverse a transfer: moves the qty back from the destination batch to the
   source warehouse, and logs a linked reversal record (the original is
   marked reversedBy so it can never be reversed twice). The Transfers tab
   wires this to a per-row "Reverse" button — see wh_vTabTransfers note.
   Returns {ok, msg, transfer?} like wh_transferStock. Legacy transfers
   (no destBatchId, pre-v1.3.1) cannot be reversed — the destination batch
   is unknown. */
/* Transfers tab "Reverse" button — success par toast + render, failure par r.msg. */
function wh_reverseTransferUI(transferId){
  var r=wh_reverseTransfer(transferId);
  if(r && r.ok){ toast("Transfer reverse ho gaya.", "ok"); render(); }
  else toast((r && r.msg) || "Reverse nahi ho saka.", "err");
}
function wh_reverseTransfer(transferId){
  if(typeof License!=="undefined" && !License.requireBilling()) return {ok:false, msg:"License active nahi hai — billing band hai."};
  if(typeof isAdmin==="function" && !isAdmin()) return {ok:false, msg:"Sirf Admin transfer reverse kar sakta hai."};
  var t=(DB.stockTransfers||[]).find(function(x){ return x.id===transferId; });
  if(!t) return {ok:false, msg:"Transfer nahi mila."};
  if(t.reversedBy) return {ok:false, msg:"Ye transfer pehle hi reverse ho chuka hai."};
  if(!t.destBatchId) return {ok:false, msg:"Ye purana transfer hai (destination batch record nahi) — reverse nahi ho sakta."};
  var p=prodById(t.productId);
  if(!p) return {ok:false, msg:"Product nahi mila."};
  if(typeof usr_lockCheck==="function" && !usr_lockCheck(p, "product")) return {ok:false, msg:"Product lock hai."};
  var qty=Math.round(Number(t.qty)*100)/100;
  var dest=(p.batches||[]).find(function(x){ return x.id===t.destBatchId; });
  if(!dest || (Number(dest.qty)||0)+1e-9 < qty)
    return {ok:false, msg:"Destination batch mein itna stock nahi raha ("+fmtNum(dest?dest.qty:0)+" "+(p.unit||"")+" hai) — reverse nahi ho sakta."};
  dest.qty=Math.round(((Number(dest.qty)||0)-qty)*100)/100;
  var src=(p.batches||[]).find(function(x){ return x.id===t.batchId; });
  if(src){
    src.qty=Math.round(((Number(src.qty)||0)+qty)*100)/100;
  } else {
    // Source batch was emptied by the transfer itself and removed — recreate
    // it with the original cost/expiry/batchNo in the source warehouse.
    src={id:uid("bt"), qty:qty, origQty:qty, cost:Number(t.cost)||0, date:t.date||todayStr(),
      ref:"transfer reversal", expiry:"", batchNo:t.batchNo||"", mfg:"",
      warehouseId:t.fromWarehouseId};
    // Expiry/batchNo/mfg come from the destination batch (same stock).
    src.expiry=dest.expiry||""; src.mfg=dest.mfg||"";
    p.batches.push(src);
  }
  /* v1.3.6: zero-qty batch rakhein (sync resurrection rokne ke liye). */
  p.batches.sort(function(x,y){ return (x.date||"")<(y.date||"")?-1:((x.date||"")>(y.date||"")?1:0); });
  syncStockFromBatches(p);
  wh_movePurchaseBatchRef(p.id, dest.id, src.id, qty); // M-M6: linkage moves back too
  var rev={id:uid("trf"), date:todayStr(), ts:Date.now(), productId:p.id, productName:p.name,
    batchId:dest.id, batchNo:t.batchNo||"", destBatchId:src.id,
    fromWarehouseId:t.toWarehouseId, toWarehouseId:t.fromWarehouseId,
    qty:qty, unit:p.unit||"", cost:Number(t.cost)||0,
    note:"Reversal of transfer " + t.id + (t.note ? " — " + t.note : ""),
    by:(session&&session.name)?(session.name+" ("+session.role+")"):(session&&session.role)||"",
    reverses:t.id};
  t.reversedBy=rev.id; t.reversedAt=Date.now(); t.ts=Date.now(); /* v1.3.9 M16 */
  DB.stockTransfers.unshift(rev);
  log("Stock transfer reversed", p.name+" "+fmtNum(qty)+" "+wh_warehouseName(t.toWarehouseId)+" → "+wh_warehouseName(t.fromWarehouseId));
  saveDB();
  return {ok:true, msg:"", transfer:rev};
}
function wh_doTransfer(){
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if(!isAdmin()){ toast("Sirf Admin stock transfer kar sakta hai.", "err"); return; }
  var p=prodById(wh_trPid);
  var b=p ? (p.batches||[]).find(function(x){ return x.id===wh_trBid; }) : null;
  if(!p || !b){ toast("Pehle product aur batch chunein.", "err"); return; }
  var r=wh_transferStock(wh_trPid, wh_trBid, wh_batchWarehouse(b), wh_trTo, wh_trQty, wh_trNote);
  if(!r.ok){ toast(r.msg, "err"); return; }
  var toName=wh_warehouseName(wh_trTo);
  wh_trBid=""; wh_trQty=""; wh_trNote="";
  render();
  toast("Transfer ho gaya: "+p.name+" "+fmtNum(r.transfer.qty)+" "+(p.unit||"")+" → "+toName+".", "ok");
}
function wh_transferProdChanged(v){ wh_trPid=v||""; wh_trBid=""; render(); }
function wh_transferBatchChanged(v){ wh_trBid=v||""; render(); }
function wh_startTransfer(pid){ wh_tab="transfers"; wh_trPid=pid||""; wh_trBid=""; wh_trTo=""; render(); }

/* ---------------- warehouse CRUD ---------------- */
function wh_openWarehouse(id){
  if(!isAdmin()){ toast("Sirf Admin warehouse add/edit kar sakta hai.", "err"); return; }
  var w=id ? wh_warehouseById(id) : {name:"", type:"warehouse", address:"", active:true};
  if(!w){ toast("Warehouse nahi mila.", "err"); return; }
  openModal(id?"Edit Warehouse":"Add Warehouse",
  '<div class="grid2"><div><label>Warehouse Name *</label><input id="wh-w-name" value="'+esc(w.name)+'" placeholder="e.g. Main Godown"></div>'+
  '<div><label>Type</label><select id="wh-w-type">'+wh_WAREHOUSE_TYPES.map(function(t){ return '<option value="'+t+'"'+(w.type===t?' selected':'')+'>'+t.charAt(0).toUpperCase()+t.slice(1)+'</option>'; }).join("")+'</select></div></div>'+
  '<div class="mt"><label>Address</label><input id="wh-w-addr" value="'+esc(w.address||"")+'" placeholder="Address (optional)"></div>'+
  (id?'<div class="mt"><label><input type="checkbox" id="wh-w-active" '+(w.active!==false?'checked':'')+'> Active</label>'+(id===wh_SHOP_ID?'<p class="small muted">Shop warehouse hamesha active rehta hai (counter ka stock yahin hai).</p>':"")+'</div>':""),
  '<button class="btn btn-ghost" onclick="closeModal()">Cancel</button><button class="btn btn-green" onclick="wh_saveWarehouse(\''+(id||"")+'\')">Save Warehouse</button>');
}
function wh_saveWarehouse(id){
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if(!isAdmin()){ toast("Sirf Admin warehouse add/edit kar sakta hai.", "err"); return; }
  var name=document.getElementById("wh-w-name").value.trim();
  if(!name){ toast("Warehouse name zaroori hai.", "err"); return; }
  var dup=wh_warehouses().some(function(w){ return w.id!==id && (w.name||"").toLowerCase()===name.toLowerCase(); });
  if(dup){ toast("Is naam ka warehouse pehle se hai.", "err"); return; }
  var type=document.getElementById("wh-w-type").value;
  var addr=document.getElementById("wh-w-addr").value.trim();
  if(id){
    var w=wh_warehouseById(id); if(!w){ toast("Warehouse nahi mila.", "err"); return; }
    var ac=document.getElementById("wh-w-active");
    if(id===wh_SHOP_ID && ac && !ac.checked){ toast("Shop warehouse deactivate nahi ho sakta (counter ka stock yahin hai).", "err"); return; }
    w.name=name; w.type=type; w.address=addr;
    if(ac) w.active=ac.checked;
    w.ts=Date.now();
    log("Warehouse updated", name);
  } else {
    DB.warehouses.push({id:uid("wh"), name:name, type:type, address:addr, active:true, ts:Date.now()});
    log("Warehouse added", name);
  }
  saveDB(); closeModal(); render(); toast("Warehouse saved.", "ok");
}
function wh_toggleWarehouse(id){
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if(!isAdmin()){ toast("Sirf Admin.", "err"); return; }
  var w=wh_warehouseById(id); if(!w) return;
  if(id===wh_SHOP_ID && w.active!==false){ toast("Shop warehouse deactivate nahi ho sakta.", "err"); return; }
  w.active = (w.active===false);
  w.ts=Date.now();
  log(w.active?"Warehouse activated":"Warehouse deactivated", w.name);
  saveDB(); render(); toast(w.active?"Warehouse activate ho gaya.":"Warehouse deactivate ho gaya.", "ok");
}
function wh_deleteWarehouse(id){
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if(!isAdmin()){ toast("Sirf Admin.", "err"); return; }
  var w=wh_warehouseById(id); if(!w) return;
  if(id===wh_SHOP_ID || id===wh_GODOWN_ID){ toast("Default warehouse delete nahi ho sakta — deactivate kar sakte hain.", "err"); return; }
  var u=wh_warehouseInUse(id);
  if(u.batches>0 || u.transfers>0){ toast("Warehouse use mein hai ("+u.batches+" batches, "+u.transfers+" transfers) — pehle stock transfer karein ya deactivate karein.", "err"); return; }
  if(!confirm("Warehouse '"+w.name+"' delete karein?")) return;
  recordDelete(id);
  DB.warehouses=DB.warehouses.filter(function(x){ return x.id!==id; });
  log("Warehouse deleted", w.name);
  saveDB(); render(); toast("Warehouse delete ho gaya.", "ok");
}

/* ---------------- priority stock ---------------- */
function wh_priorityOf(p){
  var pr=(p&&p.priority)||"medium";
  return wh_PRIORITIES.indexOf(pr)>=0 ? pr : "medium";
}
function wh_priorityLabel(pr){ return pr==="high"?"High":pr==="low"?"Low":"Medium"; }
function wh_priorityBadge(p){
  var pr=wh_priorityOf(p);
  var cls=pr==="high"?"b-red":pr==="low"?"b-gray":"b-amber";
  return '<span class="badge '+cls+'">'+wh_priorityLabel(pr)+'</span>';
}
function wh_priorityOptionsHTML(cur){
  cur=wh_priorityOf({priority:cur});
  return wh_PRIORITIES.map(function(pr){ return '<option value="'+pr+'"'+(pr===cur?' selected':'')+'>'+wh_priorityLabel(pr)+'</option>'; }).join("");
}
function wh_priorityReport(){
  var r={high:[], medium:[], low:[]};
  DB.products.forEach(function(p){ r[wh_priorityOf(p)].push(p); });
  wh_PRIORITIES.forEach(function(k){ r[k].sort(function(a,b){ return (a.name||"").localeCompare(b.name||""); }); });
  return r;
}

/* ---------------- companies (manufacturer master) ----------------
   Separate from Suppliers: a Company is the BRAND / manufacturer
   (e.g. FFC, Engro), a Supplier is the party you buy from. Products link
   via product.companyId; manufacturer text stays as fallback. */
function wh_companies(){ wh_ensureCollections(); return DB.companies; }
function wh_companyById(id){ return (DB.companies||[]).find(function(c){ return c.id===id; }) || null; }
function wh_companyOfProduct(p){
  if(!p || !p.companyId) return null;
  return wh_companyById(p.companyId);
}
function wh_companyNameForProduct(p){
  var c=wh_companyOfProduct(p);
  if(c) return c.name;
  return (p.manufacturer||"").trim() || "—";
}
function wh_companyOptionsHTML(cur){
  var h='<option value="">— No company (manufacturer text only) —</option>';
  wh_companies().slice().sort(function(a,b){ return (a.name||"").localeCompare(b.name||""); }).forEach(function(c){
    h+='<option value="'+c.id+'"'+(c.id===cur?' selected':'')+'>'+esc(c.name)+' ('+esc(c.type)+', '+esc(c.category)+')</option>';
  });
  return h;
}
function wh_companyStats(c){
  var prods=DB.products.filter(function(p){ return p.companyId===c.id; });
  var qty=0, val=0;
  prods.forEach(function(p){ var q=Number(p.stock)||0; qty+=q; val+=q*(Number(p.cost)||0); });
  return {products:prods.length, qty:Math.round(qty*100)/100, value:Math.round(val)};
}
function wh_openCompany(id){
  if(!isAdmin()){ toast("Sirf Admin company add/edit kar sakta hai.", "err"); return; }
  var c=id ? wh_companyById(id) : {name:"", type:"national", category:"other", phone:"", address:""};
  if(!c){ toast("Company nahi mili.", "err"); return; }
  openModal(id?"Edit Company":"Add Company",
  '<div class="grid2"><div><label>Company Name *</label><input id="wh-c-name" value="'+esc(c.name)+'" placeholder="e.g. Fauji Fertilizer"></div>'+
  '<div><label>Type</label><select id="wh-c-type">'+wh_COMPANY_TYPES.map(function(t){ return '<option value="'+t+'"'+(c.type===t?' selected':'')+'>'+t.charAt(0).toUpperCase()+t.slice(1)+'</option>'; }).join("")+'</select></div>'+
  '<div><label>Category</label><select id="wh-c-cat">'+wh_COMPANY_CATEGORIES.map(function(t){ return '<option value="'+t+'"'+(c.category===t?' selected':'')+'>'+t.charAt(0).toUpperCase()+t.slice(1)+'</option>'; }).join("")+'</select></div>'+
  '<div><label>Phone</label><input id="wh-c-phone" value="'+esc(c.phone||"")+'" placeholder="Phone (optional)"></div></div>'+
  '<div class="mt"><label>Address</label><input id="wh-c-addr" value="'+esc(c.address||"")+'" placeholder="Address (optional)"></div>',
  '<button class="btn btn-ghost" onclick="closeModal()">Cancel</button><button class="btn btn-green" onclick="wh_saveCompany(\''+(id||"")+'\')">Save Company</button>');
}
function wh_saveCompany(id){
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if(!isAdmin()){ toast("Sirf Admin company add/edit kar sakta hai.", "err"); return; }
  var name=document.getElementById("wh-c-name").value.trim();
  if(!name){ toast("Company name zaroori hai.", "err"); return; }
  var dup=wh_companies().some(function(c){ return c.id!==id && (c.name||"").toLowerCase()===name.toLowerCase(); });
  if(dup){ toast("Is naam ki company pehle se hai.", "err"); return; }
  var data={name:name, type:document.getElementById("wh-c-type").value,
    category:document.getElementById("wh-c-cat").value,
    phone:document.getElementById("wh-c-phone").value.trim(),
    address:document.getElementById("wh-c-addr").value.trim()};
  if(id){
    var c=wh_companyById(id); if(!c){ toast("Company nahi mili.", "err"); return; }
    Object.assign(c, data); c.ts=Date.now();
    log("Company updated", name);
  } else {
    data.id=uid("cmp"); data.ts=Date.now();
    DB.companies.push(data);
    log("Company added", name);
  }
  saveDB(); closeModal(); render(); toast("Company saved.", "ok");
}
function wh_deleteCompany(id){
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if(!isAdmin()){ toast("Sirf Admin.", "err"); return; }
  var c=wh_companyById(id); if(!c) return;
  var linked=DB.products.filter(function(p){ return p.companyId===id; }).length;
  if(!confirm("Company '"+c.name+"' delete karein?"+(linked?"\n\n"+linked+" products is se linked hain — un ka company link hat jayega (manufacturer text reh jayega).":""))) return;
  DB.products.forEach(function(p){ if(p.companyId===id){ p.companyId=""; p.ts=Date.now(); } });
  recordDelete(id);
  DB.companies=DB.companies.filter(function(x){ return x.id!==id; });
  log("Company deleted", c.name);
  saveDB(); render(); toast("Company delete ho gayi.", "ok");
}
/* Link products whose manufacturer text matches a company name (only fills
   empty companyId — never overwrites a manual link). */
function wh_autoLinkCompanies(){
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if(!isAdmin()){ toast("Sirf Admin.", "err"); return; }
  var byName={};
  wh_companies().forEach(function(c){ byName[normName(c.name)]=c; });
  var n=0;
  DB.products.forEach(function(p){
    if(p.companyId) return;
    var c=byName[normName(p.manufacturer||"")];
    if(c){ p.companyId=c.id; p.ts=Date.now(); n++; }
  });
  if(n){ log("Companies auto-linked", n+" products"); saveDB(); render(); toast(n+" products companies se link ho gaye.", "ok"); }
  else toast("Koi unlinked product manufacturer se match nahi hua.", "");
}

/* ---------------- reports: register / expiry / min-stock ---------------- */
function wh_purchasedQty(p){
  var n=normName(p.name), q=0;
  DB.purchases.forEach(function(o){ (o.items||[]).forEach(function(it){ if(normName(it.name)===n) q+=(Number(it.recQty)||0); }); });
  return Math.round(q*100)/100;
}
function wh_soldQty(p){
  var q=0;
  DB.sales.forEach(function(s){ (s.items||[]).forEach(function(it){ if(it.pid===p.id) q+=(Number(it.qty)||0); }); });
  return Math.round(q*100)/100;
}
/* Company-wise stock register (all-time). Opening is DERIVED
   (current + sold − purchased) because opening stock is not stored
   separately; stock adjustments fold into the derived figure. */
function wh_companyRegister(){
  var groups={};
  DB.products.forEach(function(p){
    var c=wh_companyOfProduct(p);
    var k=c ? ("c:"+c.id) : ((p.manufacturer||"").trim() ? ("m:"+normName(p.manufacturer)) : "none");
    if(!groups[k]) groups[k]={key:k, companyId:c?c.id:"", name:c?c.name:((p.manufacturer||"").trim()||"— No company"),
      type:c?c.type:"—", category:c?c.category:"—", linked:!!c, products:0, opening:0, purchased:0, sold:0, current:0, value:0};
    var g=groups[k];
    var pur=wh_purchasedQty(p), sold=wh_soldQty(p), cur=Number(p.stock)||0;
    g.products++; g.purchased+=pur; g.sold+=sold; g.current+=cur;
    g.opening+=Math.round((cur+sold-pur)*100)/100;
    g.value+=cur*(Number(p.cost)||0);
  });
  return Object.keys(groups).map(function(k){ return groups[k]; }).sort(function(a,b){ return b.value-a.value; });
}
/* Company-wise expiry: every dated batch with qty > 0, grouped by company,
   earliest expiry first inside each group. */
function wh_companyExpiry(){
  var groups={};
  DB.products.forEach(function(p){
    (p.batches||[]).forEach(function(b){
      if(!((Number(b.qty)||0)>0) || !b.expiry) return;
      var c=wh_companyOfProduct(p);
      var name=c?c.name:((p.manufacturer||"").trim()||"— No company");
      var k=c ? ("c:"+c.id) : ("m:"+normName(p.manufacturer||""));
      if(!groups[k]) groups[k]={name:name, items:[]};
      groups[k].items.push({p:p, b:b, days:wh_daysToExpiry(b.expiry)});
    });
  });
  var out=Object.keys(groups).map(function(k){ var g=groups[k]; g.items.sort(function(a,b){ return a.days-b.days; }); return g; });
  out.sort(function(a,b){ return (a.items[0]?a.items[0].days:999)-(b.items[0]?b.items[0].days:999); });
  return out;
}
function wh_minStockList(x){
  x=Number(x);
  if(isNaN(x)) x=0;
  return DB.products.filter(function(p){ return p.active!==false && (Number(p.stock)||0)<=x; })
    .sort(function(a,b){ return (Number(a.stock)||0)-(Number(b.stock)||0); });
}

/* ---------------- HTML helpers used by surgical edits ---------------- */
/* Batch <option> list for the sale screen: FEFO order, expiry + warehouse
   shown, near-expiry warned, expired batches DISABLED (cannot be picked). */
function wh_batchOptionsHTML(p, selectedBid){
  var h='<option value="">Auto (FEFO — pehle expire hone wali)</option>';
  if(!p) return h;
  var bs=(p.batches||[]).filter(function(b){ return (Number(b.qty)||0)>0; }).slice();
  bs.sort(wh_fefoSort);
  bs.forEach(function(b){
    var d=wh_daysToExpiry(b.expiry);
    var exp=b.expiry ? (' • Exp: '+fmtDate(b.expiry)) : '';
    var warn="";
    if(d!==null && d<0) warn=' • EXPIRED — blocked';
    else if(d!==null && d<=wh_expiryWarnDays()) warn=' • '+d+' din baqi!';
    h+='<option value="'+b.id+'"'+(selectedBid===b.id?' selected':'')+(d!==null&&d<0?' disabled':'')+'>'
      +esc((b.batchNo?b.batchNo+' • ':"")+(b.ref||'Batch')+' • '+fmtNum(b.qty)+' '+esc(p.unit||"")+' • '+wh_warehouseName(wh_batchWarehouse(b))+exp+warn)+'</option>';
  });
  return h;
}
/* Small per-warehouse breakdown for the inventory list stock cell. */
function wh_stockPerWarehouseHTML(p){
  var m=wh_stockByWarehouse(p);
  var keys=Object.keys(m).filter(function(k){ return m[k]>1e-9; });
  if(!keys.length) return "";
  return '<div class="small" style="opacity:.75">'+keys.map(function(k){ return esc(wh_warehouseName(k))+': '+fmtNum(m[k]); }).join(' • ')+'</div>';
}
/* Plain-text per-warehouse breakdown (HTML-safe) for the product detail modal. */
function wh_stockPerWarehouseText(p){
  var m=wh_stockByWarehouse(p);
  var keys=Object.keys(m).filter(function(k){ return m[k]>1e-9; });
  if(!keys.length) return "—";
  return keys.map(function(k){ return esc(wh_warehouseName(k))+": "+fmtNum(m[k])+" "+esc(p.unit||""); }).join(" • ");
}

/* ---------------- main view ---------------- */
function wh_setTab(t){ wh_tab=t; render(); }
function wh_vWarehouse(){
  wh_ensureCollections();
  var tabs=[["warehouses","Warehouses"],["transfers","Stock Transfer"],["priority","Priority Stock"],
            ["minstock","Min Stock Query"],["companies","Companies"],["reports","Company Reports"]];
  var expired=wh_expiredStockList();
  var near=wh_nearExpiryCount();
  var val=DB.products.reduce(function(a,p){ return a+(Number(p.stock)||0)*(Number(p.cost)||0); },0);
  var body="";
  if(wh_tab==="transfers") body=wh_vTabTransfers();
  else if(wh_tab==="priority") body=wh_vTabPriority();
  else if(wh_tab==="minstock") body=wh_vTabMinStock();
  else if(wh_tab==="companies") body=wh_vTabCompanies();
  else if(wh_tab==="reports") body=wh_vTabReports();
  else body=wh_vTabWarehouses();
  return '<div class="grid4 mb">'
    +'<div class="stat"><div class="lbl">Warehouses</div><div class="val">'+wh_activeWarehouses().length+'</div><div class="sub">'+wh_warehouses().length+' total (incl. inactive)</div></div>'
    +'<div class="stat"><div class="lbl">Stock Value (cost)</div><div class="val">'+maskAmt(fmt(val))+'</div><div class="sub">all warehouses</div></div>'
    +'<div class="stat"><div class="lbl">Expired Stock</div><div class="val">'+expired.length+' items</div><div class="sub">'+(expired.length?esc(expired[0].p.name)+' — sale blocked':'koi expired stock nahi')+'</div></div>'
    +'<div class="stat"><div class="lbl">Near Expiry ('+wh_expiryWarnDays()+' din)</div><div class="val">'+near+' batches</div><div class="sub">FEFO inhein pehle bechega</div></div>'
    +'</div>'
    +'<div class="card"><div class="tabs">'+tabs.map(function(t){ return '<button class="'+(wh_tab===t[0]?'on':'')+'" onclick="wh_setTab(\''+t[0]+'\')">'+t[1]+'</button>'; }).join("")+'</div>'
    +body+'</div>';
}

/* ---------------- tab: warehouses ---------------- */
function wh_wSearch(el){ var pos=el.selectionStart; wh_wq=el.value; render(); keepSearchFocus("wh-w-search", pos); }
function wh_vTabWarehouses(){
  var wq=(wh_wq||"").toLowerCase();
  var aws=wh_activeWarehouses();
  var cards=wh_warehouses().map(function(w){
    var st=wh_warehouseStats(w.id);
    var u=wh_warehouseInUse(w.id);
    var isDef=(w.id===wh_SHOP_ID || w.id===wh_GODOWN_ID);
    var btns=isAdmin()
      ? '<button class="btn btn-ghost btn-sm" onclick="wh_openWarehouse(\''+w.id+'\')">Edit</button> '
        + (w.id===wh_SHOP_ID ? "" : '<button class="btn btn-amber btn-sm" onclick="wh_toggleWarehouse(\''+w.id+'\')">'+(w.active!==false?"Deactivate":"Activate")+'</button> ')
        + ((!isDef && u.batches===0 && u.transfers===0) ? '<button class="btn btn-red btn-sm" onclick="wh_deleteWarehouse(\''+w.id+'\')">Delete</button>' : "")
      : "";
    return '<div style="border:1px solid var(--line);border-radius:10px;padding:12px 14px">'
      +'<div class="row"><div><b style="font-size:15px">'+esc(w.name)+'</b> <span class="badge b-blue">'+esc(w.type)+'</span> '+(w.active===false?'<span class="badge b-gray">Inactive</span>':'<span class="badge b-green">Active</span>')+'</div>'
      +'<div style="display:flex;gap:6px;flex-wrap:wrap">'+btns+'</div></div>'
      +(w.address?'<div class="small muted">'+esc(w.address)+'</div>':"")
      +'<div class="small mt">'+st.products+' products • '+fmtNum(st.qty)+' units • Value: <b>'+maskAmt(fmt(st.value))+'</b></div>'
      +((isDef||u.batches>0||u.transfers>0) ? '<div class="small muted">'+(isDef?"Default warehouse — delete nahi ho sakta. ":"")+(u.batches>0?u.batches+" batches yahan hain. ":"")+'</div>' : "")
      +'</div>';
  }).join("");
  var rows=DB.products.filter(function(p){
    if((Number(p.stock)||0)<=0) return false;
    if(!wq) return true;
    return (p.name+" "+(p.sku||"")+" "+wh_companyNameForProduct(p)).toLowerCase().indexOf(wq)>=0;
  }).sort(function(a,b){ return (a.name||"").localeCompare(b.name||""); });
  var matrix=rows.length
    ? '<table class="tbl"><tr><th>Product</th>'+aws.map(function(w){ return '<th class="num">'+esc(w.name)+'</th>'; }).join("")+'<th class="num">Total</th><th></th></tr>'
      +rows.map(function(p){
        return '<tr><td><b>'+esc(p.name)+'</b><div class="small">'+esc(p.sku||"")+' • '+esc(wh_companyNameForProduct(p))+'</div></td>'
          +aws.map(function(w){ var q=wh_stockInWarehouse(p, w.id); return '<td class="num">'+(q>1e-9?fmtNum(q):"—")+'</td>'; }).join("")
          +'<td class="num"><b>'+fmtNum(p.stock)+' '+esc(p.unit||"")+'</b></td>'
          +'<td><button class="btn btn-ghost btn-sm" onclick="wh_startTransfer(\''+p.id+'\')">Transfer</button></td></tr>';
      }).join("")+'</table>'
    : '<div class="empty">Koi stocked product nahi mila.</div>';
  return '<div class="toolbar"><b style="font-size:16px">Warehouses</b><span style="flex:1"></span>'
    +(isAdmin()?'<button class="btn btn-green" onclick="wh_openWarehouse()">+ Add Warehouse</button>':"")
    +'</div>'
    +'<div class="grid2 mb">'+cards+'</div>'
    +'<h3 class="mt">Stock per Warehouse</h3>'
    +'<div class="toolbar"><input class="grow" id="wh-w-search" placeholder="Product / company search..." value="'+esc(wh_wq)+'" oninput="wh_wSearch(this)" autocomplete="off"></div>'
    +matrix
    +'<h3 class="mt">Warehouse Settings</h3>'
    +'<div class="grid2"><div><label>Expiry warning — kitne din pehle batayein</label><input id="wh-set-warn" type="number" min="1" max="365" value="'+wh_expiryWarnDays()+'"></div>'
    +'<div style="display:flex;align-items:flex-end">'+(isAdmin()?'<button class="btn btn-green" onclick="wh_saveWhSettings()">Save Settings</button>':"")+'</div></div>'
    +'<p class="small muted mt">FEFO selling: bina-expiry wali purani batch pehle bikti hai, phir sab se pehle expire hone wali batch. Expired batch se sale BLOCK hai — wo yahan dikhegi lekin counter par nahi bikegi. Deactivated warehouse ka stock freeze hota hai (na bikega, na sellable mein gina jayega).</p>';
}
function wh_saveWhSettings(){
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if(!isAdmin()){ toast("Sirf Admin.", "err"); return; }
  var d=Math.round(Number(document.getElementById("wh-set-warn").value)||0);
  if(d<1 || d>365){ toast("Warning din 1 se 365 ke darmiyan likhein.", "err"); return; }
  if(!DB.settings.warehouse) DB.settings.warehouse={};
  DB.settings.warehouse.expiryWarnDays=d;
  saveDB(); render(); toast("Warehouse settings save ho gayi.", "ok");
}

/* ---------------- tab: stock transfer ---------------- */
function wh_vTabTransfers(){
  var p=wh_trPid ? prodById(wh_trPid) : null;
  var b=p ? (p.batches||[]).find(function(x){ return x.id===wh_trBid; }) : null;
  var fromWid=b ? wh_batchWarehouse(b) : "";
  var prodOpts='<option value="">— Product chunein —</option>'+DB.products.filter(function(x){ return (Number(x.stock)||0)>0; })
    .sort(function(a,b2){ return (a.name||"").localeCompare(b2.name||""); })
    .map(function(x){ return '<option value="'+x.id+'"'+(x.id===wh_trPid?' selected':'')+'>'+esc(x.name)+' ('+fmtNum(x.stock)+' '+esc(x.unit||"")+' total)</option>'; }).join("");
  var batchOpts='<option value="">— Batch chunein —</option>';
  if(p){
    batchOpts+=(p.batches||[]).filter(function(x){ return (Number(x.qty)||0)>0; }).map(function(x){
      var d=wh_daysToExpiry(x.expiry);
      var lbl=(x.batchNo?x.batchNo+' • ':"")+wh_warehouseName(wh_batchWarehouse(x))+' • '+fmtNum(x.qty)+' '+esc(p.unit||"")+(x.expiry?' • Exp: '+fmtDate(x.expiry):"")+(d!==null&&d<0?' • EXPIRED':"");
      return '<option value="'+x.id+'"'+(x.id===wh_trBid?' selected':'')+'>'+esc(lbl)+'</option>';
    }).join("");
  }
  var logRows=(DB.stockTransfers||[]).slice(0,50).map(function(t){
    var revCell=isAdmin()?(t.reversedBy?'<span class="small muted">Reversed</span>':(t.destBatchId?'<button class="btn btn-ghost btn-sm" onclick="wh_reverseTransferUI(\''+t.id+'\')">Reverse</button>':'<span class="small muted">—</span>')):'';
    return '<tr><td>'+fmtDate(t.date)+'</td><td>'+esc(t.productName)+(t.batchNo?' <span class="small">('+esc(t.batchNo)+')</span>':"")+'</td><td>'+esc(wh_warehouseName(t.fromWarehouseId))+' → <b>'+esc(wh_warehouseName(t.toWarehouseId))+'</b></td><td class="num">'+fmtNum(t.qty)+' '+esc(t.unit||"")+'</td><td>'+esc(t.by||"—")+'</td><td>'+esc(t.note||"")+'</td><td>'+revCell+'</td></tr>';
  }).join("");
  return '<h3>Stock Transfer</h3>'
    +'<p class="small muted mb">Ek batch ka maal ek warehouse se doosre mein bhejein. Total stock nahi badlega — sirf jagah badlegi.</p>'
    +'<div class="grid2">'
    +'<div><label>Product</label><select onchange="wh_transferProdChanged(this.value)">'+prodOpts+'</select></div>'
    +'<div><label>Batch (kis batch se transfer karna hai)</label><select onchange="wh_transferBatchChanged(this.value)" '+(p?"":"disabled")+'>'+batchOpts+'</select></div>'
    +'<div><label>From Warehouse</label><input value="'+esc(fromWid?wh_warehouseName(fromWid):"—")+'" disabled></div>'
    +'<div><label>To Warehouse</label><select onchange="wh_trTo=this.value">'+'<option value="">— Warehouse chunein —</option>'+wh_warehouseOptionsHTML(wh_trTo, fromWid)+'</select></div>'
    +'<div><label>Qty '+(b?' (batch mein '+fmtNum(b.qty)+' '+esc(p.unit||"")+' hai)':"")+'</label><input type="number" min="0" step="any" value="'+esc(wh_trQty)+'" oninput="wh_trQty=this.value" placeholder="Qty"></div>'
    +'<div><label>Note (optional)</label><input value="'+esc(wh_trNote)+'" oninput="wh_trNote=this.value" placeholder="e.g. Godown se shop restock"></div>'
    +'</div>'
    +(b&&wh_isExpired(b)?'<p class="small mt" style="color:var(--red)"><b>Warning:</b> ye batch EXPIRED hai — transfer ho jayega (quarantine/return ke liye), lekin is se sale phir bhi BLOCK rahegi.</p>':"")
    +'<div class="mt">'+(isAdmin()?'<button class="btn btn-green" onclick="wh_doTransfer()">Transfer Stock</button>':'<span class="small muted">Sirf Admin transfer kar sakta hai.</span>')+'</div>'
    +'<h3 class="mt">Transfer Log</h3>'
    +(logRows?'<table class="tbl"><tr><th>Date</th><th>Product</th><th>From → To</th><th class="num">Qty</th><th>By</th><th>Note</th><th></th></tr>'+logRows+'</table>'
      :'<div class="empty">Abhi koi transfer nahi hua.</div>');
}

/* ---------------- tab: priority stock ---------------- */
function wh_priSearch(el){ var pos=el.selectionStart; wh_priQ=el.value; render(); keepSearchFocus("wh-pri-search", pos); }
function wh_vTabPriority(){
  var rep=wh_priorityReport();
  var total=DB.products.length;
  var q=(wh_priQ||"").toLowerCase();
  var match=function(p){ return !q || ((p.name||"")+" "+(p.sku||"")+" "+wh_companyNameForProduct(p)).toLowerCase().indexOf(q)>=0; };
  var sec=function(pr, title, desc){
    var list=rep[pr].filter(match);
    if(!list.length) return '<h3 class="mt">'+title+' (0)</h3><p class="small muted">'+desc+(q?" — is search mein koi product nahi.":" — koi product nahi.")+'</p>';
    var rows=list.map(function(p){
      var low=(Number(p.stock)||0)<=(Number(p.alertQty)||0);
      return '<tr'+(low?' class="low"':"")+'>'
        +'<td><b>'+esc(p.name)+'</b><div class="small">'+esc(p.sku||"")+'</div></td>'
        +'<td>'+esc(wh_companyNameForProduct(p))+'</td>'
        +'<td class="num">'+fmtNum(p.stock)+' '+esc(p.unit||"")+'</td>'
        +'<td class="num">'+fmtNum(wh_sellableQty(p))+'</td>'
        +'<td class="num">'+fmtNum(p.alertQty)+'</td>'
        +'<td class="num">'+maskAmt(fmt((Number(p.stock)||0)*(Number(p.cost)||0)))+'</td>'
        +'<td>'+(low?'<span class="badge b-amber">Low</span>':'<span class="badge b-green">OK</span>')+'</td></tr>';
    }).join("");
    return '<h3 class="mt">'+title+' ('+list.length+')</h3><p class="small muted">'+desc+'</p>'
      +'<table class="tbl"><tr><th>Product</th><th>Company</th><th class="num">Stock</th><th class="num">Sellable</th><th class="num">Alert Qty</th><th class="num">Value</th><th>Status</th></tr>'+rows+'</table>';
  };
  return '<div class="toolbar"><b style="font-size:16px">Priority Stock</b><span style="flex:1"></span><input class="grow" id="wh-pri-search" placeholder="Search product..." value="'+esc(wh_priQ)+'" oninput="wh_priSearch(this)" autocomplete="off"><button class="btn btn-blue btn-sm" onclick="wh_printPriority()">🖨 Print</button></div>'
    +'<p class="small muted mb">Har product ki priority Inventory → Edit Product se set hoti hai. High priority items sab se zaroori hain — in ka stock kabhi khatam nahi hona chahiye.</p>'
    +'<div class="grid4 mb">'
    +'<div class="stat"><div class="lbl">High Priority</div><div class="val">'+rep.high.length+'</div><div class="sub">sab se zaroori items</div></div>'
    +'<div class="stat"><div class="lbl">Medium Priority</div><div class="val">'+rep.medium.length+'</div><div class="sub">default priority</div></div>'
    +'<div class="stat"><div class="lbl">Low Priority</div><div class="val">'+rep.low.length+'</div><div class="sub">kam zaroori items</div></div>'
    +'<div class="stat"><div class="lbl">Total Products</div><div class="val">'+total+'</div><div class="sub">all priorities</div></div>'
    +'</div>'
    +sec("high", "🔴 High Priority", "Roz bikne wali / season ki zaroori items")
    +sec("medium", "🟡 Medium Priority", "Normal items")
    +sec("low", "⚪ Low Priority", "Kabhi kabhi bikne wali items");
}
function wh_printPriority(){
  var rep=wh_priorityReport();
  var tbl=function(pr, title){
    var rows=rep[pr].map(function(p){ return '<tr><td>'+esc(p.name)+'</td><td>'+esc(wh_companyNameForProduct(p))+'</td><td style="text-align:right">'+fmtNum(p.stock)+' '+esc(p.unit||"")+'</td><td style="text-align:right">'+fmt(p.cost)+'</td></tr>'; }).join("");
    return '<h3>'+title+' ('+rep[pr].length+')</h3>'+(rows?'<table><tr><th>Product</th><th>Company</th><th>Stock</th><th>Cost</th></tr>'+rows+'</table>':'<p>Koi product nahi.</p>');
  };
  doPrint("Priority Stock Report",
    '<h2>'+esc(DB.settings.shopName)+' — Priority Stock Report</h2><p>Printed: '+fmtDate(todayStr())+'</p>'
    +tbl("high","High Priority")+tbl("medium","Medium Priority")+tbl("low","Low Priority"), true);
}

/* ---------------- tab: manual minimum-stock query ---------------- */
function wh_minStockGo(){
  var el=document.getElementById("wh-min-input");
  wh_minQty=Math.round((Number(el?el.value:0)||0)*100)/100;
  render();
}
function wh_minSearch(el){ var pos=el.selectionStart; wh_minQ=el.value; render(); keepSearchFocus("wh-min-search", pos); }
function wh_vTabMinStock(){
  var q=(wh_minQ||"").toLowerCase();
  var list=wh_minStockList(wh_minQty).filter(function(p){ return !q || ((p.name||"")+" "+(p.sku||"")+" "+wh_companyNameForProduct(p)).toLowerCase().indexOf(q)>=0; });
  var rows=list.map(function(p){
    return '<tr><td><b>'+esc(p.name)+'</b><div class="small">'+esc(p.sku||"")+' • '+esc(p.category||"General")+'</div></td>'
      +'<td>'+esc(wh_companyNameForProduct(p))+'</td>'
      +'<td class="num"><b>'+fmtNum(p.stock)+' '+esc(p.unit||"")+'</b></td>'
      +'<td class="num">'+fmtNum(wh_sellableQty(p))+'</td>'
      +'<td>'+wh_priorityBadge(p)+'</td>'
      +'<td class="num">'+fmtNum(p.alertQty)+'</td>'
      +'<td><button class="btn btn-ghost btn-sm" onclick="viewProduct(\''+p.id+'\')">View</button></td></tr>';
  }).join("");
  return '<div class="toolbar"><b style="font-size:16px">Minimum Stock Query</b><span style="flex:1"></span><input class="grow" id="wh-min-search" placeholder="Search product..." value="'+esc(wh_minQ)+'" oninput="wh_minSearch(this)" autocomplete="off"><button class="btn btn-blue btn-sm" onclick="wh_printMinStock()">🖨 Print</button></div>'
    +'<p class="small muted mb">Koi bhi tadad likhein — us se KAM stock wali tamam items dikh jayengi. (Dynamic One wali "manual minimum stock" query.)</p>'
    +'<div class="toolbar"><label style="margin:0">Show items below</label>'
    +'<input id="wh-min-input" type="number" min="0" step="any" value="'+wh_minQty+'" style="width:120px" onkeydown="if(event.key===\'Enter\')wh_minStockGo()">'
    +'<button class="btn btn-green" onclick="wh_minStockGo()">Show Items</button>'
    +[5,10,20,50].map(function(n){ return '<button class="btn btn-sm '+(wh_minQty===n?'btn-amber':'btn-ghost')+'" onclick="wh_minQty='+n+';render()">'+n+'</button>'; }).join("")
    +'</div>'
    +(list.length
      ? '<p class="small mb"><b>'+list.length+'</b> items ka stock <b>'+fmtNum(wh_minQty)+'</b> se kam hai.</p>'
        +'<table class="tbl"><tr><th>Product</th><th>Company</th><th class="num">Stock</th><th class="num">Sellable</th><th>Priority</th><th class="num">Alert Qty</th><th></th></tr>'+rows+'</table>'
      : '<div class="empty">'+(q?"Is search mein koi item nahi mila.":"Koi item "+fmtNum(wh_minQty)+" se kam stock mein nahi hai. 👍")+'</div>');
}
function wh_printMinStock(){
  var list=wh_minStockList(wh_minQty);
  var rows=list.map(function(p){ return '<tr><td>'+esc(p.name)+'</td><td>'+esc(wh_companyNameForProduct(p))+'</td><td style="text-align:right">'+fmtNum(p.stock)+' '+esc(p.unit||"")+'</td><td>'+wh_priorityLabel(wh_priorityOf(p))+'</td></tr>'; }).join("");
  doPrint("Minimum Stock Report",
    '<h2>'+esc(DB.settings.shopName)+' — Items Below '+fmtNum(wh_minQty)+'</h2><p>Printed: '+fmtDate(todayStr())+' • '+list.length+' items</p>'
    +(rows?'<table><tr><th>Product</th><th>Company</th><th>Stock</th><th>Priority</th></tr>'+rows+'</table>':'<p>Koi item nahi.</p>'), true);
}

/* ---------------- tab: companies ---------------- */
function wh_compSearch(el){ var pos=el.selectionStart; wh_q=el.value; render(); keepSearchFocus("wh-comp-search", pos); }
function wh_vTabCompanies(){
  var comps=wh_companies().slice().sort(function(a,b){ return (a.name||"").localeCompare(b.name||""); });
  var compRows=comps.map(function(c){
    var st=wh_companyStats(c);
    return '<tr><td><b>'+esc(c.name)+'</b>'+(c.phone?'<div class="small">📞 '+esc(c.phone)+'</div>':"")+(c.address?'<div class="small">'+esc(c.address)+'</div>':"")+'</td>'
      +'<td><span class="badge b-blue">'+esc(c.type)+'</span></td>'
      +'<td>'+esc(c.category)+'</td>'
      +'<td class="num">'+st.products+'</td>'
      +'<td class="num">'+maskAmt(fmt(st.value))+'</td>'
      +'<td style="white-space:nowrap">'+(isAdmin()?'<button class="btn btn-ghost btn-sm" onclick="wh_openCompany(\''+c.id+'\')">Edit</button> <button class="btn btn-red btn-sm" onclick="wh_deleteCompany(\''+c.id+'\')">Delete</button>':"")+'</td></tr>';
  }).join("");
  var q=(wh_q||"").toLowerCase();
  var plist=DB.products.filter(function(p){
    var c=wh_companyOfProduct(p);
    if(wh_compSel && p.companyId!==wh_compSel) return false;
    if(wh_compType!=="all" && (!c || c.type!==wh_compType)) return false;
    if(wh_compCat!=="all" && (!c || c.category!==wh_compCat)) return false;
    if(q && (p.name+" "+(p.sku||"")+" "+wh_companyNameForProduct(p)).toLowerCase().indexOf(q)<0) return false;
    return true;
  }).sort(function(a,b){ return (a.name||"").localeCompare(b.name||""); });
  var prodRows=plist.map(function(p){
    var c=wh_companyOfProduct(p);
    return '<tr><td><b>'+esc(p.name)+'</b><div class="small">'+esc(p.sku||"")+' • '+esc(p.category||"General")+'</div></td>'
      +'<td>'+esc(wh_companyNameForProduct(p))+(c?"":' <span class="badge b-gray">unlinked</span>')+'</td>'
      +'<td>'+(c?esc(c.type):"—")+'</td>'
      +'<td>'+(c?esc(c.category):"—")+'</td>'
      +'<td class="num">'+fmtNum(p.stock)+' '+esc(p.unit||"")+'</td>'
      +'<td class="num">'+maskAmt(fmt(p.price))+'</td></tr>';
  }).join("");
  return '<div class="toolbar"><b style="font-size:16px">Companies (Manufacturer Master)</b><span style="flex:1"></span>'
    +(isAdmin()?'<button class="btn btn-ghost" onclick="wh_autoLinkCompanies()">🔗 Auto-link by Manufacturer</button> <button class="btn btn-green" onclick="wh_openCompany()">+ Add Company</button>':"")
    +'</div>'
    +'<p class="small muted mb">Company = manufacturer / brand (jaise FFC, Engro). Supplier se alag hai — Supplier wo party hai jis se aap khareedte hain. "Auto-link" un products ko company se jodta hai jin ka manufacturer naam company se milta hai.</p>'
    +(compRows?'<table class="tbl"><tr><th>Company</th><th>Type</th><th>Category</th><th class="num">Products</th><th class="num">Stock Value</th><th></th></tr>'+compRows+'</table>'
      :'<div class="empty">Abhi koi company nahi hai — "+ Add Company" se shuru karein.</div>')
    +'<h3 class="mt">Products by Company / Type / Category</h3>'
    +'<div class="toolbar"><input class="grow" id="wh-comp-search" placeholder="Product / company search..." value="'+esc(wh_q)+'" oninput="wh_compSearch(this)" autocomplete="off">'
    +'<select onchange="wh_compSel=this.value;render()"><option value="">All Companies</option>'+wh_companies().map(function(c){ return '<option value="'+c.id+'"'+(wh_compSel===c.id?' selected':'')+'>'+esc(c.name)+'</option>'; }).join("")+'</select>'
    +'<select onchange="wh_compType=this.value;render()"><option value="all">All Types</option>'+wh_COMPANY_TYPES.map(function(t){ return '<option value="'+t+'"'+(wh_compType===t?' selected':'')+'>'+t.charAt(0).toUpperCase()+t.slice(1)+'</option>'; }).join("")+'</select>'
    +'<select onchange="wh_compCat=this.value;render()"><option value="all">All Categories</option>'+wh_COMPANY_CATEGORIES.map(function(t){ return '<option value="'+t+'"'+(wh_compCat===t?' selected':'')+'>'+t.charAt(0).toUpperCase()+t.slice(1)+'</option>'; }).join("")+'</select></div>'
    +(prodRows?'<table class="tbl"><tr><th>Product</th><th>Company</th><th>Type</th><th>Category</th><th class="num">Stock</th><th class="num">Sale Price</th></tr>'+prodRows+'</table>'
      :'<div class="empty">Is filter mein koi product nahi.</div>');
}

/* ---------------- tab: company reports ---------------- */
function wh_regSearch(el){ var pos=el.selectionStart; wh_regQ=el.value; render(); keepSearchFocus("wh-reg-search", pos); }
function wh_vTabReports(){
  var q=(wh_regQ||"").toLowerCase();
  var reg=wh_companyRegister().filter(function(g){
    if(!q) return true;
    if(((g.name||"")+" "+(g.type||"")+" "+(g.category||"")).toLowerCase().indexOf(q)>=0) return true;
    /* product naam se bhi: jis company ki koi product match kare, wo row dikhe */
    return DB.products.some(function(p){
      var c=wh_companyOfProduct(p);
      var key=c ? ("c:"+c.id) : ((p.manufacturer||"").trim() ? ("m:"+normName(p.manufacturer)) : "none");
      return key===g.key && ((p.name||"")+" "+(p.sku||"")).toLowerCase().indexOf(q)>=0;
    });
  });
  var regRows=reg.map(function(g){
    return '<tr><td><b>'+esc(g.name)+'</b>'+(g.linked?"":' <span class="badge b-gray">unlinked</span>')+'</td>'
      +'<td>'+esc(g.type)+'</td><td>'+esc(g.category)+'</td>'
      +'<td class="num">'+g.products+'</td>'
      +'<td class="num">'+fmtNum(g.opening)+'</td>'
      +'<td class="num">'+fmtNum(g.purchased)+'</td>'
      +'<td class="num">'+fmtNum(g.sold)+'</td>'
      +'<td class="num"><b>'+fmtNum(g.current)+'</b></td>'
      +'<td class="num">'+maskAmt(fmt(Math.round(g.value)))+'</td></tr>';
  }).join("");
  var exp=wh_companyExpiry().map(function(g){
    if(!q) return g;
    if((g.name||"").toLowerCase().indexOf(q)>=0) return g;
    return {name:g.name, items:g.items.filter(function(x){ return (x.p.name||"").toLowerCase().indexOf(q)>=0; })};
  }).filter(function(g){ return g.items.length>0; });
  var expHtml=exp.length ? exp.map(function(g){
    var rows=g.items.map(function(x){
      return '<tr'+(x.days<0?' class="low"':"")+'>'
        +'<td><b>'+esc(x.p.name)+'</b></td>'
        +'<td>'+esc(x.b.batchNo||"—")+'</td>'
        +'<td>'+esc(wh_warehouseName(wh_batchWarehouse(x.b)))+'</td>'
        +'<td class="num">'+fmtNum(x.b.qty)+' '+esc(x.p.unit||"")+'</td>'
        +'<td>'+fmtDate(x.b.expiry)+'</td>'
        +'<td class="num">'+(x.days<0 ? '<span class="badge b-red">'+Math.abs(x.days)+'d ago (EXPIRED)</span>' : x.days===0 ? '<span class="badge b-red">Today!</span>' : x.days<=wh_expiryWarnDays() ? '<span class="badge b-amber">'+x.days+' din</span>' : x.days+' din')+'</td></tr>';
    }).join("");
    return '<h4 class="mt">'+esc(g.name)+' ('+g.items.length+' batches)</h4>'
      +'<table class="tbl"><tr><th>Product</th><th>Batch No</th><th>Warehouse</th><th class="num">Qty</th><th>Expiry</th><th class="num">Days Left</th></tr>'+rows+'</table>';
  }).join("") : '<div class="empty">'+(q?"Is search mein koi batch nahi mila.":"Kisi batch ki expiry date nahi hai.")+'</div>';
  return '<div class="toolbar"><b style="font-size:16px">Company-wise Stock Register</b><span style="flex:1"></span><input class="grow" id="wh-reg-search" placeholder="Search product / company..." value="'+esc(wh_regQ)+'" oninput="wh_regSearch(this)" autocomplete="off"><button class="btn btn-blue btn-sm" onclick="wh_printRegister()">🖨 Print Register</button></div>'
    +'<p class="small muted mb">All-time register. Opening derived hai (current + sold − purchased) — stock adjustments isi mein shamil hain. "Unlinked" rows wo products hain jin ka company master se link nahi (manufacturer text se group hue).</p>'
    +(regRows?'<table class="tbl"><tr><th>Company</th><th>Type</th><th>Category</th><th class="num">Products</th><th class="num">Opening</th><th class="num">Purchased</th><th class="num">Sold</th><th class="num">Current</th><th class="num">Value</th></tr>'+regRows+'</table>'
      :'<div class="empty">'+(q?"Is search mein koi company nahi mili.":"Abhi koi product nahi hai.")+'</div>')
    +'<h3 class="mt">Company-wise Expiry View</h3>'
    +'<p class="small muted mb">Har company ki batches expiry ke hisab se — sab se pehle expire hone wali upar. FEFO inhein pehle bechega; EXPIRED wali sale se BLOCK hain.</p>'
    +expHtml;
}
function wh_printRegister(){
  var reg=wh_companyRegister();
  var rows=reg.map(function(g){ return '<tr><td>'+esc(g.name)+'</td><td style="text-align:right">'+g.products+'</td><td style="text-align:right">'+fmtNum(g.opening)+'</td><td style="text-align:right">'+fmtNum(g.purchased)+'</td><td style="text-align:right">'+fmtNum(g.sold)+'</td><td style="text-align:right">'+fmtNum(g.current)+'</td><td style="text-align:right">'+fmt(Math.round(g.value))+'</td></tr>'; }).join("");
  doPrint("Company-wise Stock Register",
    '<h2>'+esc(DB.settings.shopName)+' — Company-wise Stock Register</h2><p>Printed: '+fmtDate(todayStr())+' • Opening = current + sold − purchased (derived)</p>'
    +'<table><tr><th>Company</th><th>Products</th><th>Opening</th><th>Purchased</th><th>Sold</th><th>Current</th><th>Value</th></tr>'+rows+'</table>', true);
}
