/* WS1 Warehouse module tests — jsdom harness in test-frontend.js style.
   Standalone run:  node modules/warehouse.test.js        (from saas-app/)
   Requires:        npm install   (jsdom is a devDependency)

   Loads pos-base.html, evals modules/warehouse.js into the page, then
   applies the INTEGRATION SHIM below — the exact surgical edits from
   warehouse.INTEGRATION.md (E1/E2 seed+migrate, E8 consumeFIFO -> FEFO,
   E9 availStock -> sellable) — so the tests run against the POST-INTEGRATION
   app, exactly as the integrator will ship it. If the shim and the spec
   ever drift, these tests fail loudly.

   The integrator merges these tests into test-frontend.js by copying the
   test("...") bodies; test() here is a tiny local runner (same name, same
   shape as the suite's ok() checks). All fixture data uses obviously fake
   names ("Test ...", "Demo ..."). */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'pos-base.html'), 'utf-8');
const moduleSrc = fs.readFileSync(path.join(__dirname, 'warehouse.js'), 'utf-8');
const errors = [];

const dom = new JSDOM(html, {
  url: 'http://localhost/pos-base.html', // http origin so jsdom localStorage works (file:// throws)
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  beforeParse(window) {
    window.addEventListener('error', e => errors.push('window.onerror: ' + e.message));
    if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
    if (!window.requestAnimationFrame) window.requestAnimationFrame = cb => setTimeout(cb, 16);
    if (!window.fetch) window.fetch = () => Promise.reject(new Error('offline-test'));
    window.confirm = () => true; // auto-confirm deletes in tests
  }
});

const { window } = dom;
const DBget = () => window.eval('typeof DB!=="undefined" ? DB : null');
const wait = ms => new Promise(r => setTimeout(r, ms));

// local date helper (todayStr() is local-time based; toISOString would drift)
const dPlus = n => { const d = new Date(); d.setDate(d.getDate() + n);
  const m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + m + '-' + day; };

const results = [];
function test(name, fn){
  try { fn(); results.push(['PASS ' + name, true]); }
  catch (e) { results.push(['FAIL ' + name + ' — ' + (e && e.message || e), false]); }
}
function assert(cond, msg){ if (!cond) throw new Error(msg || 'assert failed'); }
function eq(a, b, msg){ if (a !== b) throw new Error((msg || '') + ' expected ' + JSON.stringify(b) + ' got ' + JSON.stringify(a)); }

(async () => {
  await wait(2500); // let scripts + login/db init settle

  // ---- load the module + apply the integration shim ----
  window.eval(moduleSrc);
  window.eval('session={name:"Test Admin", role:"admin"}');
  // v1.3.1: wh_transferStock / wh_reverseTransfer are billing-gated, so the
  // suite tests a LICENSED shop (same seed as counter.test.js).
  window.eval(`DB.settings.license = {key:'AMPOS-TEST-SHOP-ABCD-LZZB',type:'lifetime',activatedAt:Date.now(),expiresAt:null,status:'active',lastCheck:Date.now()};`);
  window.eval(`DB.settings.setupDone=true; DB.settings.shopName="Test Shop";`);
  // E1/E2: collections + settings + defaults (mirror of seedDB/migrateDB spec)
  window.eval(`
    DB.warehouses = DB.warehouses || [];
    DB.companies = DB.companies || [];
    DB.stockTransfers = DB.stockTransfers || [];
    if(!DB.settings.warehouse) DB.settings.warehouse = {expiryWarnDays: 30};
  `);
  window.wh_ensureWarehouses();
  // E8: consumeFIFO delegates to FEFO. E9: availStock counts sellable only.
  window.eval(`consumeFIFO = function(p, qty, preferBid){ return wh_consumeFEFO(p, qty, preferBid); };`);
  window.eval(`availStock = function(p){ return Math.round((wh_sellableQty(p)-heldQty(p.id))*100)/100; };`);

  // ---- fixtures (obviously fake data) ----
  const EXP10 = dPlus(10), EXP20 = dPlus(20), EXP30 = dPlus(30), EXP90 = dPlus(90);
  const EXP_NEG2 = dPlus(-2), EXP_NEG5 = dPlus(-5);
  window.eval(`
    DB.companies.push({id:'cmp-test', name:'Test Agro Co', type:'national', category:'fertilizer', phone:'', address:'', ts:Date.now()});
    DB.products.push({id:'prd-fefo', name:'TEST FEFO SEED', sku:'FEFO-1', category:'Seed', manufacturer:'FEFO Test Co', unit:'bag', cost:100, price:150, stock:40, alertQty:5, active:true, priority:'medium', companyId:'', ts:Date.now(), batches:[
      {id:'bt-old', qty:10, origQty:10, cost:100, date:'2026-01-01', ref:'purchase A', expiry:'${EXP30}', batchNo:'B-OLD', mfg:'', warehouseId:'wh-shop'},
      {id:'bt-new', qty:10, origQty:10, cost:100, date:'2026-06-01', ref:'purchase B', expiry:'${EXP10}', batchNo:'B-NEW', mfg:'', warehouseId:'wh-shop'},
      {id:'bt-noexp', qty:10, origQty:10, cost:100, date:'2026-06-02', ref:'purchase C', expiry:'', batchNo:'B-NOEXP', mfg:'', warehouseId:'wh-shop'},
      {id:'bt-exp', qty:10, origQty:10, cost:100, date:'2026-01-02', ref:'purchase D', expiry:'${EXP_NEG5}', batchNo:'B-EXP', mfg:'', warehouseId:'wh-shop'}
    ]});
    DB.products.push({id:'prd-trf', name:'TEST TRANSFER DAP', sku:'TRF-1', category:'Fertilizer', manufacturer:'Test Agro Co', unit:'bag', cost:500, price:600, stock:100, alertQty:5, active:true, priority:'medium', companyId:'', ts:Date.now(), batches:[
      {id:'bt-trf1', qty:100, origQty:100, cost:500, date:'2026-06-01', ref:'purchase', expiry:'${EXP90}', batchNo:'T-1', mfg:'', warehouseId:'wh-shop'}
    ]});
    DB.products.push({id:'prd-low', name:'TEST LOW STOCK', sku:'LOW-1', category:'Pesticide', manufacturer:'Other Test Co', unit:'bottle', cost:200, price:300, stock:3, alertQty:5, active:true, priority:'high', companyId:'', ts:Date.now(), batches:[
      {id:'bt-low1', qty:3, origQty:3, cost:200, date:'2026-06-01', ref:'purchase', expiry:'', batchNo:'', mfg:'', warehouseId:'wh-shop'}
    ]});
    DB.products.push({id:'prd-mid', name:'TEST MID STOCK', sku:'MID-1', category:'Seed', manufacturer:'', unit:'kg', cost:50, price:80, stock:15, alertQty:5, active:true, priority:'low', companyId:'', ts:Date.now(), batches:[
      {id:'bt-mid1', qty:15, origQty:15, cost:50, date:'2026-06-01', ref:'purchase', expiry:'', batchNo:'', mfg:'', warehouseId:'wh-shop'}
    ]});
    DB.products.push({id:'prd-high', name:'TEST HIGH STOCK', sku:'HI-1', category:'Fertilizer', manufacturer:'', unit:'bag', cost:300, price:400, stock:50, alertQty:5, active:true, priority:'medium', companyId:'', ts:Date.now(), batches:[
      {id:'bt-hi1', qty:50, origQty:50, cost:300, date:'2026-06-01', ref:'purchase', expiry:'', batchNo:'', mfg:'', warehouseId:'wh-shop'}
    ]});
    DB.products.push({id:'prd-reg', name:'TEST REG FERT', sku:'REG-1', category:'Fertilizer', manufacturer:'Test Agro Co', unit:'bag', cost:400, price:500, stock:22, alertQty:5, active:true, priority:'medium', companyId:'cmp-test', ts:Date.now(), batches:[
      {id:'bt-reg1', qty:15, origQty:15, cost:400, date:'2026-06-01', ref:'purchase', expiry:'', batchNo:'R-1', mfg:'', warehouseId:'wh-shop'},
      {id:'bt-reg2', qty:5, origQty:5, cost:400, date:'2026-06-01', ref:'purchase', expiry:'${EXP20}', batchNo:'R-2', mfg:'', warehouseId:'wh-godown'},
      {id:'bt-reg3', qty:2, origQty:2, cost:400, date:'2026-06-01', ref:'purchase', expiry:'${EXP_NEG2}', batchNo:'R-3', mfg:'', warehouseId:'wh-shop'}
    ]});
    DB.products.push({id:'prd-pref', name:'TEST PREF SEED', sku:'PRF-1', category:'Seed', manufacturer:'', unit:'bag', cost:100, price:150, stock:20, alertQty:5, active:true, priority:'medium', companyId:'', ts:Date.now(), batches:[
      {id:'bt-p1', qty:10, origQty:10, cost:100, date:'2026-06-01', ref:'purchase', expiry:'${EXP30}', batchNo:'P-1', mfg:'', warehouseId:'wh-shop'},
      {id:'bt-p2', qty:10, origQty:10, cost:100, date:'2026-06-01', ref:'purchase', expiry:'${EXP10}', batchNo:'P-2', mfg:'', warehouseId:'wh-shop'}
    ]});
    DB.products.push({id:'prd-exppref', name:'TEST EXPPREF', sku:'EXP-1', category:'Seed', manufacturer:'', unit:'bag', cost:100, price:150, stock:20, alertQty:5, active:true, priority:'medium', companyId:'', ts:Date.now(), batches:[
      {id:'bt-e1', qty:10, origQty:10, cost:100, date:'2026-06-01', ref:'purchase', expiry:'${EXP_NEG5}', batchNo:'E-1', mfg:'', warehouseId:'wh-shop'},
      {id:'bt-e2', qty:10, origQty:10, cost:100, date:'2026-06-01', ref:'purchase', expiry:'${EXP10}', batchNo:'E-2', mfg:'', warehouseId:'wh-shop'}
    ]});
    DB.purchases.push({id:'pur-test-1', date:'2026-06-01', ts:Date.now(), supplier:'Test Agro Co', status:'received', total:4000, advance:4000, balance:0, items:[{name:'TEST REG FERT', qty:10, unit:'bag', cost:400, amount:4000, recQty:10, batchNo:'', mfg:'', exp:''}]});
    DB.products.push({id:'prd-batchlink', name:'TEST BATCHLINK', sku:'BL-1', category:'Seed', manufacturer:'', unit:'bag', cost:100, price:150, stock:20, alertQty:5, active:true, priority:'medium', companyId:'', ts:Date.now(), batches:[
      {id:'bt-bl1', qty:20, origQty:20, cost:100, date:'2026-06-01', ref:'purchase', expiry:'', batchNo:'BL-1', mfg:'', warehouseId:'wh-shop'}
    ]});
    DB.products.push({id:'prd-frozen', name:'TEST FROZEN', sku:'FRZ-1', category:'Seed', manufacturer:'', unit:'bag', cost:100, price:150, stock:20, alertQty:5, active:true, priority:'medium', companyId:'', ts:Date.now(), batches:[
      {id:'bt-frz-shop', qty:10, origQty:10, cost:100, date:'2026-06-01', ref:'purchase', expiry:'', batchNo:'', mfg:'', warehouseId:'wh-shop'},
      {id:'bt-frz-godown', qty:10, origQty:10, cost:100, date:'2026-06-01', ref:'purchase', expiry:'', batchNo:'', mfg:'', warehouseId:'wh-godown'}
    ]});
    DB.purchases.push({id:'pur-batchlink', date:'2026-06-01', ts:Date.now(), supplier:'Test Supplier', status:'received', total:2000, advance:2000, balance:0, items:[{name:'TEST BATCHLINK', qty:20, unit:'bag', cost:100, amount:2000, recQty:20, batchIds:[{bid:'bt-bl1', qty:20}]}]});
    DB.sales.push({id:'sale-test-1', no:'INV-TEST-0001', date:'2026-06-02', ts:Date.now(), customerId:null, customerName:'Walk-in', walkin:true, walkinPhone:'', items:[{pid:'prd-reg', name:'TEST REG FERT', qty:5, unit:'bag', rate:500, cost:400, amount:2500, batches:[]}], subtotal:2500, discount:0, discPct:0, total:2500, paid:2500, due:0, cashPaid:2500, method:'cash', by:'admin', cashier:'Test Admin'});
  `);

  const P = id => DBget().products.find(p => p.id === id);
  const B = (p, bid) => p.batches.find(b => b.id === bid);

  // ---- warehouse seeding + CRUD ----
  test('warehouses seeded with Shop + Godown defaults', () => {
    const ws = DBget().warehouses;
    const shop = ws.find(w => w.id === 'wh-shop');
    const godown = ws.find(w => w.id === 'wh-godown');
    assert(shop && shop.name === 'Shop' && shop.type === 'shop' && shop.active !== false, 'Shop default missing');
    assert(godown && godown.name === 'Godown' && godown.type === 'godown', 'Godown default missing');
  });

  test('warehouse CRUD via modal: add + edit + deactivate + delete', () => {
    const doc = window.document;
    window.wh_openWarehouse();
    doc.getElementById('wh-w-name').value = 'Test Warehouse North';
    doc.getElementById('wh-w-type').value = 'warehouse';
    doc.getElementById('wh-w-addr').value = 'Test Road';
    window.wh_saveWarehouse('');
    let w = DBget().warehouses.find(x => x.name === 'Test Warehouse North');
    assert(w, 'warehouse not added');
    assert(w.type === 'warehouse' && w.address === 'Test Road' && typeof w.ts === 'number' && w.ts > 0, 'fields/ts wrong');
    window.wh_openWarehouse(w.id);
    doc.getElementById('wh-w-name').value = 'Test Warehouse North 2';
    window.wh_saveWarehouse(w.id);
    w = DBget().warehouses.find(x => x.id === w.id);
    eq(w.name, 'Test Warehouse North 2', 'edit did not save');
    window.wh_toggleWarehouse(w.id);
    eq(DBget().warehouses.find(x => x.id === w.id).active, false, 'deactivate failed');
    window.wh_toggleWarehouse(w.id);
    eq(DBget().warehouses.find(x => x.id === w.id).active, true, 'reactivate failed');
    window.wh_deleteWarehouse(w.id);
    assert(!DBget().warehouses.find(x => x.id === w.id), 'delete failed');
    assert(DBget().deleted.some(d => d.id === w.id), 'delete left no tombstone');
  });

  test('Shop warehouse cannot be deactivated', () => {
    window.wh_toggleWarehouse('wh-shop');
    assert(DBget().warehouses.find(w => w.id === 'wh-shop').active !== false, 'Shop got deactivated');
  });

  test('warehouse delete blocked while it holds stock', () => {
    window.eval(`DB.warehouses.push({id:'wh-busy', name:'Busy Test WH', type:'godown', address:'', active:true, ts:Date.now()});`);
    window.eval(`DB.products.find(p=>p.id==='prd-trf').batches.push({id:'bt-busy', qty:5, origQty:5, cost:500, date:'2026-06-01', ref:'test', expiry:'', batchNo:'', mfg:'', warehouseId:'wh-busy'});`);
    window.wh_deleteWarehouse('wh-busy');
    assert(DBget().warehouses.find(w => w.id === 'wh-busy'), 'busy warehouse was deleted');
    // cleanup: remove the test batch + warehouse directly
    window.eval(`DB.products.find(p=>p.id==='prd-trf').batches = DB.products.find(p=>p.id==='prd-trf').batches.filter(b=>b.id!=='bt-busy');`);
    window.eval(`DB.warehouses = DB.warehouses.filter(w=>w.id!=='wh-busy');`);
  });

  // ---- transfers ----
  test('transfer math: source shrinks, dest batch created, total unchanged, log written', () => {
    const before = DBget().stockTransfers.length;
    const r = window.wh_transferStock('prd-trf', 'bt-trf1', 'wh-shop', 'wh-godown', 30, 'test move');
    assert(r.ok, 'transfer failed: ' + r.msg);
    const p = P('prd-trf');
    eq(B(p, 'bt-trf1').qty, 70, 'source batch qty');
    eq(p.stock, 100, 'total stock changed by transfer');
    const dest = p.batches.find(b => b.warehouseId === 'wh-godown');
    assert(dest && dest.qty === 30, 'dest batch missing/wrong qty');
    eq(dest.cost, 500, 'dest batch cost');
    eq(dest.expiry, EXP90, 'dest batch expiry');
    eq(window.wh_stockInWarehouse(p, 'wh-shop'), 70, 'shop stock');
    eq(window.wh_stockInWarehouse(p, 'wh-godown'), 30, 'godown stock');
    eq(DBget().stockTransfers.length, before + 1, 'transfer log entry missing');
    const tr = DBget().stockTransfers[0];
    eq(tr.productId, 'prd-trf', 'log productId');
    eq(tr.fromWarehouseId, 'wh-shop', 'log from');
    eq(tr.toWarehouseId, 'wh-godown', 'log to');
    eq(tr.qty, 30, 'log qty');
    assert(typeof tr.ts === 'number' && tr.ts > 0, 'log ts missing');
  });

  test('transfer blocks over-transfer (no mutation)', () => {
    const p = P('prd-trf');
    const before = DBget().stockTransfers.length;
    const r = window.wh_transferStock('prd-trf', 'bt-trf1', 'wh-shop', 'wh-godown', 200, '');
    assert(!r.ok, 'over-transfer allowed');
    eq(B(p, 'bt-trf1').qty, 70, 'source batch mutated by blocked transfer');
    eq(DBget().stockTransfers.length, before, 'blocked transfer logged');
  });

  test('transfer blocks same warehouse + inactive destination', () => {
    let r = window.wh_transferStock('prd-trf', 'bt-trf1', 'wh-shop', 'wh-shop', 5, '');
    assert(!r.ok, 'same-warehouse transfer allowed');
    window.eval(`DB.warehouses.find(w=>w.id==='wh-godown').active=false;`);
    r = window.wh_transferStock('prd-trf', 'bt-trf1', 'wh-shop', 'wh-godown', 5, '');
    assert(!r.ok, 'transfer to inactive warehouse allowed');
    window.eval(`DB.warehouses.find(w=>w.id==='wh-godown').active=true;`);
  });

  test('transfer of expired batch allowed (quarantine) but stays expired', () => {
    const r = window.wh_transferStock('prd-fefo', 'bt-exp', 'wh-shop', 'wh-godown', 4, 'quarantine');
    assert(r.ok, 'expired transfer blocked: ' + r.msg);
    const p = P('prd-fefo');
    eq(B(p, 'bt-exp').qty, 6, 'expired source qty');
    const dest = p.batches.find(b => b.warehouseId === 'wh-godown' && b.expiry === EXP_NEG5);
    assert(dest && dest.qty === 4, 'expired dest batch missing');
    assert(window.wh_isExpired(dest), 'dest batch not flagged expired');
  });

  test('M-G9 wh_transferStock refused without an active licence (no mutation)', () => {
    const p = P('prd-trf');
    const before = DBget().stockTransfers.length;
    window.eval(`DB.settings.license = {key:'AMPOS-TEST-SHOP-ABCD-LZZB', type:'yearly', activatedAt:Date.now(), expiresAt:Date.now()-86400000, status:'active', lastCheck:Date.now()};`);
    const r = window.wh_transferStock('prd-trf', 'bt-trf1', 'wh-shop', 'wh-godown', 5, 'blocked');
    assert(!r.ok, 'transfer allowed on expired licence');
    eq(B(p, 'bt-trf1').qty, 70, 'source batch mutated by blocked transfer');
    eq(DBget().stockTransfers.length, before, 'blocked transfer logged');
    window.eval(`DB.settings.license = {key:'AMPOS-TEST-SHOP-ABCD-LZZB',type:'lifetime',activatedAt:Date.now(),expiresAt:null,status:'active',lastCheck:Date.now()};`);
  });

  test('M-G9 wh_transferStock refused for non-admin + locked product', () => {
    window.eval(`session={name:"Staff X", role:"staff", permissions:{sell:true,pay:true,books:false,reports:false,settings:false}};`);
    let r = window.wh_transferStock('prd-trf', 'bt-trf1', 'wh-shop', 'wh-godown', 5, '');
    assert(!r.ok, 'staff transfer allowed');
    window.eval(`session={name:"Test Admin", role:"admin"};`);
    window.eval(`DB.products.find(p=>p.id==='prd-trf').locked = true; DB.products.find(p=>p.id==='prd-trf').lockReason = 'Audit lock';`);
    r = window.wh_transferStock('prd-trf', 'bt-trf1', 'wh-shop', 'wh-godown', 5, '');
    assert(!r.ok, 'transfer of locked product allowed');
    eq(B(P('prd-trf'), 'bt-trf1').qty, 70, 'locked product mutated');
    window.eval(`DB.products.find(p=>p.id==='prd-trf').locked = false;`);
  });

  test('M-M6 transfer splits the purchase batchIds entry + stores destBatchId', () => {
    const r = window.wh_transferStock('prd-batchlink', 'bt-bl1', 'wh-shop', 'wh-godown', 8, 'batchIds test');
    assert(r.ok, 'transfer failed: ' + r.msg);
    assert(r.transfer.destBatchId, 'transfer record has no destBatchId');
    const p = P('prd-batchlink');
    const dest = p.batches.find(b => b.id === r.transfer.destBatchId);
    assert(dest && dest.qty === 8 && dest.warehouseId === 'wh-godown', 'dest batch wrong');
    eq(B(p, 'bt-bl1').qty, 12, 'source batch qty');
    const pur = DBget().purchases.find(o => o.id === 'pur-batchlink');
    const ids = pur.items[0].batchIds;
    const srcLink = ids.find(x => x.bid === 'bt-bl1');
    const dstLink = ids.find(x => x.bid === r.transfer.destBatchId);
    eq(srcLink && srcLink.qty, 12, 'purchase batchIds source entry not split');
    eq(dstLink && dstLink.qty, 8, 'purchase batchIds dest entry missing');
    eq(ids.reduce((a, x) => a + x.qty, 0), 20, 'purchase batchIds total changed');
  });

  test('wh_reverseTransfer moves stock back + logs a linked reversal (no double reverse)', () => {
    const orig = DBget().stockTransfers.find(t => t.productId === 'prd-batchlink');
    assert(orig && orig.destBatchId, 'no transfer to reverse');
    const r = window.wh_reverseTransfer(orig.id);
    assert(r.ok, 'reverse failed: ' + r.msg);
    const p = P('prd-batchlink');
    eq(B(p, 'bt-bl1').qty, 20, 'source batch not restored');
    assert(B(p, orig.destBatchId) && B(p, orig.destBatchId).qty === 0, 'v1.3.6: dest batch retained at qty 0 after reverse (sync resurrection guard)');
    eq(p.stock, 20, 'total stock changed by reverse');
    const rev = r.transfer;
    eq(rev.reverses, orig.id, 'reversal does not link the original');
    eq(rev.fromWarehouseId, 'wh-godown', 'reversal from-warehouse wrong');
    eq(rev.toWarehouseId, 'wh-shop', 'reversal to-warehouse wrong');
    eq(rev.destBatchId, 'bt-bl1', 'reversal destBatchId wrong');
    const origNow = DBget().stockTransfers.find(t => t.id === orig.id);
    eq(origNow.reversedBy, rev.id, 'original not marked reversedBy');
    const pur = DBget().purchases.find(o => o.id === 'pur-batchlink');
    const ids = pur.items[0].batchIds;
    eq(ids.length, 1, 'purchase batchIds not merged back');
    eq(ids[0].bid, 'bt-bl1', 'purchase batchIds points at wrong batch after reverse');
    eq(ids[0].qty, 20, 'purchase batchIds qty wrong after reverse');
    const r2 = window.wh_reverseTransfer(orig.id);
    assert(!r2.ok, 'double reverse allowed');
  });

  test('wh_reverseTransfer refused when the destination batch no longer holds the qty', () => {
    const r = window.wh_transferStock('prd-batchlink', 'bt-bl1', 'wh-shop', 'wh-godown', 8, 'reverse-block test');
    assert(r.ok, 'setup transfer failed: ' + r.msg);
    const p = P('prd-batchlink');
    window.consumeFIFO(p, 5, r.transfer.destBatchId); // sell 5 from the dest batch
    const rr = window.wh_reverseTransfer(r.transfer.id);
    assert(!rr.ok, 'reverse allowed although dest batch holds only 3 of 8');
    eq(B(p, r.transfer.destBatchId).qty, 3, 'blocked reverse mutated the dest batch');
  });

  test('warehouse delete allowed after stock moved out (transfers no longer block it)', () => {
    window.eval(`DB.warehouses.push({id:'wh-tmpdel', name:'Tmp Delete WH', type:'godown', address:'', active:true, ts:Date.now()});`);
    const r1 = window.wh_transferStock('prd-batchlink', 'bt-bl1', 'wh-shop', 'wh-tmpdel', 10, 'delete test in');
    assert(r1.ok, 'transfer in failed: ' + r1.msg);
    window.wh_deleteWarehouse('wh-tmpdel');
    assert(DBget().warehouses.find(w => w.id === 'wh-tmpdel'), 'warehouse deleted while it still held stock');
    const r2 = window.wh_transferStock('prd-batchlink', r1.transfer.destBatchId, 'wh-tmpdel', 'wh-shop', 10, 'delete test out');
    assert(r2.ok, 'transfer out failed: ' + r2.msg);
    eq(window.wh_stockInWarehouse(P('prd-batchlink'), 'wh-tmpdel'), 0, 'stock still in warehouse after move-out');
    const u = window.wh_warehouseInUse('wh-tmpdel');
    eq(u.batches, 0, 'warehouseInUse still counts batches');
    eq(u.transfers, 0, 'warehouseInUse still counts spent transfers');
    window.wh_deleteWarehouse('wh-tmpdel');
    assert(!DBget().warehouses.find(w => w.id === 'wh-tmpdel'), 'warehouse NOT deletable after stock moved out');
  });

  test('M-S18 deactivated-warehouse stock is frozen: not sellable, FEFO never touches it', () => {
    const p = P('prd-frozen');
    eq(window.wh_sellableQty(p), 20, 'sellable before deactivation');
    window.eval(`DB.warehouses.find(w=>w.id==='wh-godown').active=false;`);
    eq(window.wh_sellableQty(p), 10, 'sellable still counts frozen godown stock');
    const used = window.consumeFIFO(p, 5);
    eq(used.length, 1, 'FEFO took from more than one batch');
    eq(used[0].bid, 'bt-frz-shop', 'FEFO consumed frozen godown stock');
    eq(B(p, 'bt-frz-godown').qty, 10, 'frozen batch qty changed');
    const v = window.wh_validateSaleBatches([{ pid: 'prd-frozen', qty: 11 }]);
    assert(!v.ok, 'sale of 11 passed with only 10 sellable');
    window.eval(`DB.warehouses.find(w=>w.id==='wh-godown').active=true;`);
    eq(window.wh_sellableQty(p), 15, 'sellable after reactivation (5 shop + 10 godown)');
  });

  // ---- FEFO ----
  test('FEFO v1.3.1: undated batches first (oldest date), then earliest expiry', () => {
    const p = P('prd-fefo');
    const used = window.consumeFIFO(p, 15);
    eq(used.length, 2, 'used entries');
    eq(used[0].bid, 'bt-noexp', 'first consumed should be the undated batch (bt-noexp)');
    eq(used[0].qty, 10, 'first take qty');
    eq(used[1].bid, 'bt-new', 'second consumed should be earliest expiry (bt-new, +10d)');
    eq(used[1].qty, 5, 'second take qty');
    eq(B(p, 'bt-old').qty, 10, 'bt-old remainder');
    eq(B(p, 'bt-new').qty, 5, 'bt-new remainder');
    assert(B(p, 'bt-noexp') && B(p, 'bt-noexp').qty === 0, 'v1.3.6: emptied undated batch retained at qty 0 (sync resurrection guard)');
  });

  test('FEFO v1.3.1 KAALI case: old undated batch sells before new cheap dated batch', () => {
    window.eval(`
      DB.products.push({id:'prd-kaali', name:'TEST KAALI', sku:'KAA-1', category:'Pesticide', manufacturer:'', unit:'ltr', cost:750, price:1650, stock:10, alertQty:5, active:true, priority:'medium', companyId:'', ts:Date.now(), batches:[
        {id:'bt-kaali-old', qty:5, origQty:5, cost:2500, date:'2026-10-28', ref:'purchase old', expiry:'', batchNo:'K-OLD', mfg:'', warehouseId:'wh-shop'},
        {id:'bt-kaali-new', qty:5, origQty:5, cost:750, date:'2026-12-01', ref:'purchase new', expiry:'2028-08-01', batchNo:'K-NEW', mfg:'', warehouseId:'wh-shop'}
      ]});
    `);
    const p = P('prd-kaali');
    const used = window.consumeFIFO(p, 1);
    eq(used.length, 1, 'used entries');
    eq(used[0].bid, 'bt-kaali-old', 'new cheap dated batch consumed before old undated stock (KAALI INV-20261202-0002)');
    eq(used[0].cost, 2500, 'recorded cost should be the old-batch FIFO cost 2500, not 750');
    eq(B(p, 'bt-kaali-new').qty, 5, 'new batch touched too early');
  });

  test('FEFO skips expired batches', () => {
    const p = P('prd-fefo');
    // remaining sellable: bt-old 10 + bt-new 5 = 15; expired: bt-exp 6 + godown 4
    const used = window.consumeFIFO(p, 15);
    const usedQty = used.reduce((a, u) => a + u.qty, 0);
    eq(usedQty, 15, 'consumed qty');
    eq(used[0].bid, 'bt-new', 'dated batches still order by earliest expiry first');
    eq(used[1].bid, 'bt-old', 'second dated batch wrong');
    assert(!used.some(u => u.bid === 'bt-exp'), 'expired batch consumed');
    eq(B(p, 'bt-exp').qty, 6, 'expired batch qty changed');
    eq(p.stock, 10, 'stock should be expired-only remainder');
  });

  test('FEFO: only expired stock left — nothing consumed', () => {
    const p = P('prd-fefo');
    // only expired stock left (10); a further consume takes nothing
    const used = window.consumeFIFO(p, 5);
    eq(used.length, 0, 'FEFO consumed expired stock');
    eq(p.stock, 10, 'stock changed');
  });

  test('FEFO respects hand-picked sellable batch first', () => {
    const p = P('prd-pref');
    const used = window.consumeFIFO(p, 5, 'bt-p1'); // p1 expires later (+30d) but was picked
    eq(used.length, 1, 'used entries');
    eq(used[0].bid, 'bt-p1', 'preferred batch not consumed first');
    eq(used[0].qty, 5, 'preferred take qty');
    const used2 = window.consumeFIFO(p, 10); // FEFO now: p2 (+10d) before p1 remainder
    eq(used2[0].bid, 'bt-p2', 'FEFO order after preference wrong');
  });

  test('FEFO ignores hand-picked expired batch, falls back to FEFO', () => {
    const p = P('prd-exppref');
    const used = window.consumeFIFO(p, 5, 'bt-e1'); // e1 is expired
    eq(used.length, 1, 'used entries');
    eq(used[0].bid, 'bt-e2', 'expired preferred batch consumed (or wrong fallback)');
    eq(B(p, 'bt-e1').qty, 10, 'expired batch qty changed');
  });

  test('adjustment write-off consumes expired (includeExpired)', () => {
    const p = P('prd-exppref'); // e1 expired 10, e2 5 left
    const used = window.wh_consumeFEFO(p, 12, '', { includeExpired: true });
    eq(used[0].bid, 'bt-e1', 'write-off should take expired first');
    eq(used[0].qty, 10, 'expired take qty');
    eq(B(p, 'bt-e2').qty, 3, 'remainder qty');
  });

  // ---- expired block at counter ----
  test('expired-batch block: wh_expiredBatchError + validateSaleBatches', () => {
    const p = P('prd-fefo');
    assert(window.wh_expiredBatchError(p, 'bt-exp').length > 0, 'expired batch not flagged');
    eq(window.wh_expiredBatchError(p, 'bt-old'), '', 'sellable batch flagged');
    let v = window.wh_validateSaleBatches([{ pid: 'prd-fefo', qty: 5, batchSel: 'bt-exp' }]);
    assert(!v.ok, 'expired pick passed validation');
    v = window.wh_validateSaleBatches([{ pid: 'prd-fefo', qty: 999 }]);
    assert(!v.ok, 'oversell of sellable stock passed validation');
    v = window.wh_validateSaleBatches([{ pid: 'prd-pref', qty: 2 }]);
    assert(v.ok, 'valid item failed validation: ' + v.msg);
  });

  test('availStock excludes expired stock', () => {
    const p = P('prd-fefo'); // stock 10, all expired
    eq(window.wh_sellableQty(p), 0, 'sellable qty wrong');
    eq(window.wh_expiredQty(p), 10, 'expired qty wrong');
    eq(window.availStock(p), 0, 'availStock counts expired stock');
    const q = P('prd-reg'); // stock 22, expired 2
    eq(window.wh_sellableQty(q), 20, 'reg sellable qty');
    eq(window.availStock(q), 20, 'reg availStock');
  });

  test('batch options HTML disables expired batches', () => {
    const h = window.wh_batchOptionsHTML(P('prd-reg'), '');
    assert(h.indexOf('Auto (FEFO') >= 0, 'Auto FEFO option missing');
    assert(h.indexOf('EXPIRED') >= 0, 'expired marker missing');
    assert(/<option value="bt-reg3"[^>]*disabled/.test(h), 'expired batch option not disabled');
    assert(h.indexOf('Godown') >= 0, 'warehouse name missing in options');
  });

  // ---- priority ----
  test('priority: default medium + report groups', () => {
    eq(window.wh_priorityOf({}), 'medium', 'default priority');
    eq(window.wh_priorityOf(P('prd-low')), 'high', 'high priority lost');
    const rep = window.wh_priorityReport();
    assert(rep.high.some(p => p.id === 'prd-low'), 'high group missing product');
    assert(rep.low.some(p => p.id === 'prd-mid'), 'low group missing product');
    assert(rep.medium.some(p => p.id === 'prd-high'), 'medium group missing product');
  });

  // ---- min-stock query ----
  test('min-stock query lists products below X, ascending', () => {
    const list = window.wh_minStockList(20);
    const ids = list.map(p => p.id);
    assert(ids.indexOf('prd-low') >= 0, 'low-stock product missing');
    assert(ids.indexOf('prd-mid') >= 0, 'mid-stock product missing');
    assert(ids.indexOf('prd-high') < 0, 'high-stock product included');
    eq(ids[0], 'prd-low', 'not sorted ascending (smallest first)');
    for (let i = 1; i < list.length; i++) assert(Number(list[i].stock) >= Number(list[i - 1].stock), 'sort order broken');
  });

  // ---- companies ----
  test('company CRUD via modal: add + edit + delete with tombstone', () => {
    const doc = window.document;
    window.wh_openCompany();
    doc.getElementById('wh-c-name').value = 'Demo Test Company';
    doc.getElementById('wh-c-type').value = 'multinational';
    doc.getElementById('wh-c-cat').value = 'seed';
    window.wh_saveCompany('');
    let c = DBget().companies.find(x => x.name === 'Demo Test Company');
    assert(c, 'company not added');
    eq(c.type, 'multinational', 'company type');
    eq(c.category, 'seed', 'company category');
    assert(typeof c.ts === 'number' && c.ts > 0, 'company ts missing');
    window.wh_openCompany(c.id);
    doc.getElementById('wh-c-name').value = 'Demo Test Company 2';
    window.wh_saveCompany(c.id);
    eq(DBget().companies.find(x => x.id === c.id).name, 'Demo Test Company 2', 'edit did not save');
    window.wh_deleteCompany(c.id);
    assert(!DBget().companies.find(x => x.id === c.id), 'company delete failed');
    assert(DBget().deleted.some(d => d.id === c.id), 'company delete left no tombstone');
  });

  test('company link: product shows company name, falls back to manufacturer text', () => {
    eq(window.wh_companyNameForProduct(P('prd-reg')), 'Test Agro Co', 'linked company name');
    window.eval(`DB.products.push({id:'prd-nolink', name:'TEST NOLINK', sku:'NL-1', category:'Seed', manufacturer:'Solo Mfg Co', unit:'kg', cost:10, price:20, stock:0, alertQty:5, active:true, priority:'medium', companyId:'', ts:Date.now(), batches:[]});`);
    eq(window.wh_companyNameForProduct(P('prd-nolink')), 'Solo Mfg Co', 'manufacturer fallback failed');
    eq(window.wh_companyNameForProduct(P('prd-mid')), '—', 'empty fallback wrong');
  });

  test('company register math: opening = current + sold - purchased', () => {
    const reg = window.wh_companyRegister();
    const g = reg.find(r => r.companyId === 'cmp-test');
    assert(g, 'register group for Test Agro Co missing');
    eq(g.products, 1, 'register product count');
    eq(g.purchased, 10, 'register purchased');
    eq(g.sold, 5, 'register sold');
    eq(g.current, 22, 'register current');
    eq(g.opening, 17, 'register opening (22 + 5 - 10)');
  });

  test('company auto-link by manufacturer name', () => {
    window.eval(`DB.products.push({id:'prd-autolink', name:'TEST AUTOLINK SEED', sku:'AL-1', category:'Seed', manufacturer:'Test Agro Co', unit:'kg', cost:10, price:20, stock:0, alertQty:5, active:true, priority:'medium', companyId:'', ts:Date.now(), batches:[]});`);
    window.wh_autoLinkCompanies();
    eq(P('prd-autolink').companyId, 'cmp-test', 'auto-link failed');
    eq(P('prd-reg').companyId, 'cmp-test', 'auto-link overwrote existing link');
  });

  test('company delete unlinks products (manufacturer text kept)', () => {
    window.eval(`
      DB.companies.push({id:'cmp-temp', name:'Temp Link Co', type:'local', category:'other', phone:'', address:'', ts:Date.now()});
      DB.products.push({id:'prd-templink', name:'TEST TEMPLINK', sku:'TL-1', category:'Seed', manufacturer:'Temp Link Co', unit:'kg', cost:10, price:20, stock:0, alertQty:5, active:true, priority:'medium', companyId:'cmp-temp', ts:Date.now(), batches:[]});
    `);
    window.wh_deleteCompany('cmp-temp');
    assert(!DBget().companies.find(c => c.id === 'cmp-temp'), 'temp company not deleted');
    eq(P('prd-templink').companyId, '', 'product still linked after company delete');
    eq(window.wh_companyNameForProduct(P('prd-templink')), 'Temp Link Co', 'manufacturer fallback lost');
  });

  test('company expiry view groups by company, earliest first', () => {
    const groups = window.wh_companyExpiry();
    const g = groups.find(x => x.name === 'Test Agro Co');
    assert(g, 'expiry group for Test Agro Co missing');
    // prd-reg (2 dated batches) + prd-trf (2 dated batches, auto-linked above)
    eq(g.items.length, 4, 'expiry items count');
    assert(g.items[0].days < 0, 'expired batch not first');
    assert(g.items.some(x => x.b.id === 'bt-reg2'), 'future batch bt-reg2 missing');
    assert(g.items.some(x => x.b.id === 'bt-reg3'), 'expired batch bt-reg3 missing');
    for (let i = 1; i < g.items.length; i++) assert(g.items[i].days >= g.items[i - 1].days, 'expiry sort order broken');
  });

  // ---- stock per warehouse ----
  test('stock per warehouse sums match product stock', () => {
    const p = P('prd-trf');
    const m = window.wh_stockByWarehouse(p);
    eq(m['wh-shop'], 70, 'shop sum');
    eq(m['wh-godown'], 30, 'godown sum');
    const total = Object.keys(m).reduce((a, k) => a + m[k], 0);
    eq(total, p.stock, 'per-warehouse sums do not equal product stock');
    const h = window.wh_stockPerWarehouseHTML(p);
    assert(h.indexOf('Shop') >= 0 && h.indexOf('Godown') >= 0, 'per-warehouse HTML missing warehouses');
  });

  // ---- views render ----
  test('warehouse view + all tabs render without throwing', () => {
    for (const t of ['warehouses', 'transfers', 'priority', 'minstock', 'companies', 'reports']) {
      window.eval('wh_tab="' + t + '"');
      const h = window.wh_vWarehouse();
      assert(typeof h === 'string' && h.length > 200, 'tab ' + t + ' rendered empty');
    }
    const h = window.wh_vWarehouse();
    assert(h.indexOf('Stock Transfer') >= 0 && h.indexOf('Priority Stock') >= 0 && h.indexOf('Company Reports') >= 0, 'tab bar incomplete');
    assert(h.indexOf('Expired Stock') >= 0, 'stats strip incomplete');
  });

  console.log('\n==== WAREHOUSE RESULTS ====');
  let fails = 0;
  for (const [line, passed] of results) { console.log(line); if (!passed) fails++; }
  console.log('==== ' + (results.length - fails) + '/' + results.length + ' passed ====');
  if (errors.length) { console.log('window errors:', errors.slice(0, 5)); fails += errors.length; }
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
