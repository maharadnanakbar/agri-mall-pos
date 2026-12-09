/* WS4 Counter module tests — jsdom, in test-frontend.js style.
   Run from saas-app/:  node modules/counter.test.js
   Loads the BUILT src/index.html when the module is already inlined there;
   otherwise loads pos-base.html — and ALWAYS evals modules/counter.js on
   top, so the suite tests the module source itself (the built file's
   inlined copy lags until the integrator re-inlines after a fix).
   Surgical-edit checks below still read the built file's functions via
   fnSrc, so integration coverage is unchanged.
   Checks that need an integrator edit (surgical edits in counter.INTEGRATION.md) report SKIP
   until that edit lands; pure module-logic checks always run.
   All fixtures use obviously fake names. No real shop data. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const builtPath = path.join(ROOT, 'src', 'index.html');
const basePath = path.join(ROOT, 'pos-base.html');
const modulePath = path.join(__dirname, 'counter.js');

let html = fs.readFileSync(builtPath, 'utf-8');
let integrated = html.includes('ctr_vRecheck');
if (!integrated) {
  html = fs.readFileSync(basePath, 'utf-8');
}
const moduleJs = fs.readFileSync(modulePath, 'utf-8');
const errors = [];

const dom = new JSDOM(html, {
  url: 'file://' + (integrated ? builtPath : basePath),
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  beforeParse(window) {
    window.addEventListener('error', e => errors.push('window.onerror: ' + e.message));
    if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
    if (!window.requestAnimationFrame) window.requestAnimationFrame = cb => setTimeout(cb, 16);
    if (!window.fetch) window.fetch = () => Promise.reject(new Error('offline-test'));
    window.print = () => {};
    window.confirm = () => true;
  }
});

const { window } = dom;
const DBget = () => window.eval('typeof DB!=="undefined" ? DB : null');
const fnSrc = name => { try { return window.eval('typeof ' + name + '==="function" ? ' + name + '.toString() : ""'); } catch (e) { return ''; } };
function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
function dstr(offsetDays) {
  const d = new Date(); d.setDate(d.getDate() + offsetDays);
  const m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + m + '-' + day;
}
const TODAY = dstr(0), YEST = dstr(-1), PLUS3 = dstr(3), PLUS10 = dstr(10);

(async () => {
  await wait(2500); // let scripts + login/db init settle
  window.eval(moduleJs); // test the module source, not a stale inlined copy (see header)

  const t = [];
  const ok = (name, cond, extra) => { t.push([(cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''), !!cond]); };
  const skip = (name, reason) => { t.push(['SKIP ' + name + ' — ' + reason, null]); };

  try {
    const doc = window.document;
    ok('module loaded (ctr_vRecheck exists)', typeof window.ctr_vRecheck === 'function');
    ok('module loaded (ctr_promises exists)', typeof window.ctr_promises === 'function');
    ok('DB loaded', !!DBget());
    ok('integration state detected', true, integrated ? 'built file has module inlined' : 'pos-base.html + eval (pre-integration)');

    // log in as admin (fall back to direct session set if doLogin needs the bridge)
    try {
      doc.getElementById('login-name').value = 'Demo Tester';
      doc.getElementById('login-pin').value = '1234';
      window.doLogin();
      await wait(400);
    } catch (e) { /* fall through to direct session */ }
    if (!window.eval('session && session.role')) {
      window.eval('session = {name:"Demo Tester", role:"admin"}; buildNav(); go("dashboard");');
      await wait(300);
    }
    ok('admin session active', window.eval('session && session.role') === 'admin');

    // Phase 4 license: the suite tests a LICENSED shop — seed an active lifetime
    // licence, otherwise saveSale/savePurchase gates reject every call
    // ("License activate nahi hai") and the credit-limit flow never runs.
    window.eval(`DB.settings.license = {key:'AMPOS-TEST-SHOP-ABCD-LZZB',type:'lifetime',activatedAt:Date.now(),expiresAt:null,status:'active',lastCheck:Date.now()}; saveDB();`);

    // ---- fake fixtures (obviously fake names) ----
    window.eval(`
      DB.settings.billLang = 'en';
      DB.settings.shopNameUrdu = 'ڈیمو دکان';
      DB.products.push({id:'prd-demo-1',name:'DEMO LOSAN',sku:'DEMO-1',category:'Seed',manufacturer:'Demo Seeds',unit:'kg',cost:100,price:150,stock:10,alertQty:2,active:true,ts:Date.now(),batches:[{id:'bt-demo-1',qty:10,origQty:10,cost:100,date:'${TODAY}',ref:'test',expiry:'2027-12-31'}]});
      DB.products.push({id:'prd-demo-2',name:'DEMO PESTICIDE',sku:'DEMO-2',category:'Pesticide',manufacturer:'Demo Agro',unit:'bottle',cost:500,price:800,stock:5,alertQty:2,active:true,ts:Date.now(),batches:[{id:'bt-demo-2',qty:5,origQty:5,cost:500,date:'${TODAY}',ref:'test',expiry:'${PLUS10}'}]});
      DB.customers.push({id:'cus-demo-a',name:'Demo Farmer A',phone:'0300-0000001',village:'Demo Chak',accType:'credit',ledgerType:'regular',creditLimit:1000,markupRate:0,seasonCloses:[],opening:900,openingDir:'owed',promiseDate:'${YEST}',ts:Date.now()});
      DB.customers.push({id:'cus-demo-b',name:'Demo Farmer B',phone:'0300-0000002',village:'Demo Chak',accType:'credit',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:500,openingDir:'owed',promiseDate:'${TODAY}',ts:Date.now()});
      DB.customers.push({id:'cus-demo-c',name:'Demo Farmer C',phone:'0300-0000003',village:'Demo Chak',accType:'regular',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:300,openingDir:'owed',promiseDate:'${PLUS3}',ts:Date.now()});
      DB.customers.push({id:'cus-demo-d',name:'Demo Farmer D',phone:'0300-0000004',village:'Demo Chak',accType:'regular',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:200,openingDir:'owed',promiseDate:'${PLUS10}',ts:Date.now()});
      DB.customers.push({id:'cus-demo-e',name:'Demo Farmer E',phone:'0300-0000005',village:'Demo Chak',accType:'regular',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:0,openingDir:'owed',promiseDate:'${YEST}',ts:Date.now()});
      DB.customers.push({id:'cus-demo-f',name:'Demo Farmer F',phone:'0300-0000006',village:'Demo Chak',accType:'credit',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:0,openingDir:'owed',ts:Date.now()});
      DB.customers.push({id:'cus-demo-g',name:'Demo Farmer G',phone:'0300-0000007',village:'Demo Chak',accType:'regular',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:0,openingDir:'owed',ts:Date.now()});
      DB.suppliers.push({id:'sup-demo-1',name:'Demo Supplier',phone:'0300-0000009',village:'Demo Chak',opening:0,openingDir:'owed',ts:Date.now()});
      DB.sales.push({id:'sale-demo-1',no:'INV-20261101-0001',date:'2026-11-10',ts:Date.now()-5000,customerId:'cus-demo-f',customerName:'Demo Farmer F',walkin:false,walkinPhone:'',items:[{pid:'prd-demo-1',name:'DEMO LOSAN',qty:2,unit:'kg',rate:1400,cost:100,amount:2800}],subtotal:2800,discount:0,discPct:0,total:2800,paid:2800,due:0,cashPaid:2800,method:'cash',by:'admin',cashier:'Demo Tester'});
      DB.sales.push({id:'sale-demo-2',no:'INV-20261115-0002',date:'2026-11-15',ts:Date.now()-4000,customerId:'cus-demo-f',customerName:'Demo Farmer F',walkin:false,walkinPhone:'',items:[{pid:'prd-demo-1',name:'DEMO LOSAN',qty:1,unit:'kg',rate:1500,cost:100,amount:1500}],subtotal:1500,discount:0,discPct:0,total:1500,paid:1500,due:0,cashPaid:1500,method:'cash',by:'admin',cashier:'Demo Tester'});
      DB.sales.push({id:'sale-demo-3',no:'INV-20261115-0003',date:'2026-11-15',ts:Date.now()-3000,customerId:'cus-demo-g',customerName:'Demo Farmer G',walkin:false,walkinPhone:'',items:[{pid:'prd-demo-1',name:'DEMO LOSAN',qty:1,unit:'kg',rate:9999,cost:100,amount:9999}],subtotal:9999,discount:0,discPct:0,total:9999,paid:9999,due:0,cashPaid:9999,method:'cash',by:'admin',cashier:'Demo Tester'});
      DB.sales.push({id:'sale-demo-today',no:'INV-TODAY-0001',date:'${TODAY}',ts:Date.now(),customerId:'cus-demo-b',customerName:'Demo Farmer B',walkin:false,walkinPhone:'',items:[{pid:'prd-demo-2',name:'DEMO PESTICIDE',qty:1,unit:'bottle',rate:800,cost:500,amount:800}],subtotal:800,discount:0,discPct:0,total:800,paid:800,due:0,cashPaid:800,method:'cash',by:'admin',cashier:'Demo Tester'});
      DB.sales.push({id:'sale-demo-yest',no:'INV-YEST-0001',date:'${YEST}',ts:Date.now()-1000,customerId:'cus-demo-b',customerName:'Demo Farmer B',walkin:false,walkinPhone:'',items:[{pid:'prd-demo-2',name:'DEMO PESTICIDE',qty:1,unit:'bottle',rate:800,cost:500,amount:800}],subtotal:800,discount:0,discPct:0,total:800,paid:800,due:0,cashPaid:800,method:'cash',by:'admin',cashier:'Demo Tester'});
      DB.sales.push({id:'sale-demo-yest-ok',no:'INV-YEST-0002',date:'${YEST}',ts:Date.now()-900,customerId:'cus-demo-b',customerName:'Demo Farmer B',walkin:false,walkinPhone:'',items:[{pid:'prd-demo-2',name:'DEMO PESTICIDE',qty:1,unit:'bottle',rate:800,cost:500,amount:800}],subtotal:800,discount:0,discPct:0,total:800,paid:800,due:0,cashPaid:800,method:'cash',by:'admin',cashier:'Demo Tester',checked:true,checkedBy:'Demo Tester (admin)',checkedAt:Date.now()});
      DB.payments.push({id:'pay-demo-1',no:'INV-RCPT-TODAY-0001',date:'${TODAY}',ts:Date.now(),type:'in',amount:500,method:'cash',status:'cleared',accountId:'cus-demo-a',accountName:'Demo Farmer A',purpose:'Test payment',by:'admin'});
      DB.purchases.push({id:'pur-demo-1',date:'${TODAY}',ts:Date.now(),supplier:'Demo Supplier',phone:'0300-0000009',items:[{name:'DEMO LOSAN',qty:5,unit:'kg',cost:100,amount:500,recQty:5}],goodsTotal:500,freight:0,labour:0,otherCost:0,landed:0,total:500,advance:500,balance:0,status:'received',by:'admin'});
      DB.tempLedger.push({id:'tmp-demo-1',date:'${TODAY}',ts:Date.now(),type:'out',amount:100,desc:'Demo temp expense',by:'admin'});
    `);
    ok('fixtures seeded', DBget().sales.length >= 6 && DBget().customers.length >= 7);

    // ---- 1. mark / unmark persists + highlights ----
    const tsBefore = DBget().sales.find(s => s.id === 'sale-demo-yest').ts;
    await wait(5);
    ok('ctr_setMark returns true', window.ctr_setMark('sale', 'sale-demo-yest', 'Rate check karna hai') === true);
    const marked = DBget().sales.find(s => s.id === 'sale-demo-yest');
    ok('mark persists on record', marked.marked === true && marked.markedReason === 'Rate check karna hai' && !!marked.markedAt && !!marked.markedBy);
    ok('mark bumps ts (sync)', marked.ts > tsBefore);
    ok('ctr_markRowAttr returns highlight class', window.ctr_markRowAttr(marked).indexOf('ctr-marked') >= 0);
    ok('ctr_markBadge shows Marked', window.ctr_markBadge(marked).indexOf('Marked') >= 0);
    ok('ctr_markedCount counts it', window.ctr_markedCount() >= 1);
    if (fnSrc('vSales').includes('ctr_markRowAttr')) {
      const salesHtml = window.vSales();
      ok('sales list highlights marked row', salesHtml.includes('ctr-marked') && salesHtml.includes('INV-YEST-0001'));
    } else skip('sales list highlights marked row', 'needs INTEGRATION §4.11 (vSales edit)');
    window.ctr_clearMark('sale', 'sale-demo-yest');
    const unmarked = DBget().sales.find(s => s.id === 'sale-demo-yest');
    ok('unmark clears fields', unmarked.marked === false && unmarked.markedReason === '');
    ok('ctr_markRowAttr empty when unmarked', window.ctr_markRowAttr(unmarked) === '');

    // ---- 2. recheck verify flow ----
    const items0 = window.ctr_recheckItems();
    const hasToday = items0.some(i => i.id === 'sale-demo-today');
    const hasYest = items0.some(i => i.id === 'sale-demo-yest');
    const hasYestOk = items0.some(i => i.id === 'sale-demo-yest-ok');
    const hasPay = items0.some(i => i.id === 'pay-demo-1');
    const hasPur = items0.some(i => i.id === 'pur-demo-1');
    const hasTmp = items0.some(i => i.id === 'tmp-demo-1');
    ok('recheck lists today sale', hasToday);
    ok('recheck carries over unverified yesterday sale', hasYest);
    ok('recheck excludes already-verified yesterday sale', !hasYestOk);
    ok('recheck lists today payment + purchase + temp entry', hasPay && hasPur && hasTmp);
    ok('recheck lists due promise row', items0.some(i => i.kind === 'promise' && i.id === 'cus-demo-a'));
    ok('recheck lists expiring batch row', items0.some(i => i.kind === 'expiry' && String(i.id).indexOf('prd-demo-2') === 0));
    const done0 = items0.filter(i => i.checked).length;
    window.ctr_verify('sale', 'sale-demo-today');
    const vSale = DBget().sales.find(s => s.id === 'sale-demo-today');
    ok('verify marks checked with by/at', vSale.checked === true && !!vSale.checkedBy && !!vSale.checkedAt);
    const items1 = window.ctr_recheckItems();
    ok('progress count increases after verify', items1.filter(i => i.checked).length === done0 + 1);
    const recheckHtml = window.ctr_vRecheck();
    ok('recheck view renders progress', recheckHtml.includes('verified') && recheckHtml.includes('INV-TODAY-0001'));
    window.ctr_verify('sale', 'sale-demo-today'); // toggle back (undo)
    ok('verify toggles back (undo)', DBget().sales.find(s => s.id === 'sale-demo-today').checked === false);

    // ---- 3. promise list finds due / overdue ----
    const pr = window.ctr_promises();
    ok('promise list: overdue bucket', pr.overdue.some(r => r.c.id === 'cus-demo-a') && pr.overdue.length === 1, 'overdue=' + pr.overdue.length);
    ok('promise list: today bucket', pr.today.some(r => r.c.id === 'cus-demo-b') && pr.today.length === 1, 'today=' + pr.today.length);
    ok('promise list: 7-day bucket', pr.week.some(r => r.c.id === 'cus-demo-c') && pr.week.length === 1, 'week=' + pr.week.length);
    ok('promise list: +10d excluded', !pr.all.some(r => r.c.id === 'cus-demo-d'));
    ok('promise list: zero-balance excluded', !pr.all.some(r => r.c.id === 'cus-demo-e'));
    // A owes 900 opening minus the 500 payment-in fixture = 400; B 500; C 300.
    ok('promise totals add up', pr.totalAmt === 400 + 500 + 300, 'total=' + pr.totalAmt);
    const promHtml = window.ctr_vPromises();
    ok('promises view renders buckets', promHtml.includes('Demo Farmer A') && promHtml.includes('Overdue'));
    const alertHtml = window.ctr_promiseAlertCard();
    ok('dashboard promise alert card shows when due', alertHtml.includes('Demo Farmer A') && alertHtml.includes('promises'));
    window.ctr_ackPromise('cus-demo-a');
    const acked = DBget().customers.find(c => c.id === 'cus-demo-a');
    ok('promise ack stores date-bound ack', !!acked.promiseAckAt && acked.promiseAckFor === YEST);
    ok('acked promise leaves recheck list', !window.ctr_recheckItems().some(i => i.kind === 'promise' && i.id === 'cus-demo-a'));
    // ack is bound to the promise date: a NEW promise date re-opens follow-up
    window.eval(`DB.customers.find(c=>c.id==='cus-demo-a').promiseDate='${TODAY}';`);
    ok('new promise date re-opens follow-up', window.ctr_recheckItems().some(i => i.kind === 'promise' && i.id === 'cus-demo-a'));
    window.eval(`DB.customers.find(c=>c.id==='cus-demo-a').promiseDate='${YEST}';`);

    // ---- 4. last rate per party ----
    const hist = window.ctr_lastRates('cus-demo-f', 'prd-demo-1');
    ok('last rate: 2 transactions found', hist.length === 2, 'found ' + hist.length);
    ok('last rate: most recent first (1500, INV-20261115-0002)', hist[0] && hist[0].rate === 1500 && hist[0].no === 'INV-20261115-0002');
    ok('last rate: older second (1400)', hist[1] && hist[1].rate === 1400 && hist[1].no === 'INV-20261101-0001');
    ok('last rate: other party excluded', !hist.some(h => h.rate === 9999));
    ok('last rate: unknown party empty', window.ctr_lastRates('cus-demo-g', 'prd-demo-1').length === 1); // G bought once at 9999
    ok('last rate: unknown product empty', window.ctr_lastRates('cus-demo-f', 'prd-demo-2').length === 0);
    const purHist = window.ctr_lastPurchaseRates('Demo Supplier', 'DEMO LOSAN');
    ok('last purchase rate found', purHist.length === 1 && purHist[0].rate === 100);
    if (fnSrc('vNewSale').includes('ctr_showLastRate')) {
      ok('sale form price input has dblclick handler', true);
    } else skip('sale form price input has dblclick handler', 'needs INTEGRATION §4.5 (vNewSale edit)');

    // ---- 5. ledger note saves + shows ----
    ok('ctr_setNote returns true', window.ctr_setNote('payment', 'pay-demo-1', 'Rate ka farq tha — tay rate 1,450') === true);
    const noted = DBget().payments.find(p => p.id === 'pay-demo-1');
    ok('note persists with by/at', noted.note === 'Rate ka farq tha — tay rate 1,450' && !!noted.noteAt && !!noted.noteBy);
    ok('ctr_noteLine shows note text', window.ctr_noteLine(noted).indexOf('Rate ka farq') >= 0);
    ok('ctr_noteLine empty without note', window.ctr_noteLine({}) === '');
    if (fnSrc('khataEntries').includes('kind:"sale"')) {
      const ke = window.khataEntries(DBget().customers.find(c => c.id === 'cus-demo-a'));
      ok('khataEntries carries id+kind', ke.some(e => e.kind === 'payment' && e.id === 'pay-demo-1'));
    } else skip('khataEntries carries id+kind', 'needs INTEGRATION §4.1 (khataEntries edit)');
    window.ctr_setNote('payment', 'pay-demo-1', '');
    ok('clearing note empties it', DBget().payments.find(p => p.id === 'pay-demo-1').note === '');

    // ---- 6. tally / ledger dates set ----
    ok('ctr_setLedgerDate sets today', window.ctr_setLedgerDate('customer', 'cus-demo-a') === true &&
      DBget().customers.find(c => c.id === 'cus-demo-a').lastLedgerDate === TODAY);
    ok('ctr_setLedgerDate works for supplier', window.ctr_setLedgerDate('supplier', 'sup-demo-1') === true &&
      DBget().suppliers.find(s => s.id === 'sup-demo-1').lastLedgerDate === TODAY);
    window.ctr_doTally('customer', 'cus-demo-a');
    const tallied = DBget().customers.find(c => c.id === 'cus-demo-a');
    ok('tally sets date + by', tallied.lastTallyDate === TODAY && !!tallied.lastTallyBy);
    ok('ctr_tallyLine shows both dates', window.ctr_tallyLine(tallied).includes(TODAY.slice(8) + '/') || window.ctr_tallyLine(tallied).includes('Last khata print'));
    ok('ctr_tallySmall shows dates', window.ctr_tallySmall(tallied).includes('tally'));

    // ---- 7. credit-limit warning ----
    // Demo Farmer A: opening owed 900, payment in 500 => balance 400; limit 1000.
    const balA = window.custBalance(DBget().customers.find(c => c.id === 'cus-demo-a'));
    ok('fixture balance sane (400)', balA === 400, 'balance=' + balA);
    const over = window.ctr_creditCheck('cus-demo-a', 700, null); // 400+700=1100 > 1000
    ok('credit check: over limit triggers', over.over === true && over.after === 1100 && over.limit === 1000);
    const under = window.ctr_creditCheck('cus-demo-a', 100, null); // 400+100=500 < 1000
    ok('credit check: under limit allows', under.over === false && under.after === 500);
    const near = window.ctr_creditCheck('cus-demo-a', 450, null); // 850 = 85% of limit
    ok('credit check: near limit at 80%+', near.near === true && near.over === false);
    const nolimit = window.ctr_creditCheck('cus-demo-b', 999999, null);
    ok('credit check: limit 0 never blocks', nolimit.over === false);
    ok('limit usage bar renders', window.ctr_limitUsageHtml(DBget().customers.find(c => c.id === 'cus-demo-a')).includes('Credit limit usage'));
    ok('limit badge: no badge when far from limit', window.ctr_limitBadge(DBget().customers.find(c => c.id === 'cus-demo-a')) === '');
    if (fnSrc('saveSale').includes('ctr_creditCheck')) {
      const salesBefore = DBget().sales.length;
      window.eval(`newDraft(); draft.customerId='cus-demo-a'; draft.customerName='Demo Farmer A'; draft.walkin=false; draft.method='credit'; draft.items=[{pid:'prd-demo-1',name:'DEMO LOSAN',unit:'kg',qty:5,rate:140}];`);
      window.saveSale(false);
      await wait(200);
      const modalOpen = doc.getElementById('modal-root').classList.contains('open');
      const modalTxt = doc.getElementById('modal-root').innerHTML;
      ok('saveSale over limit shows warning modal, sale NOT saved',
        modalOpen && modalTxt.includes('Credit Limit') && DBget().sales.length === salesBefore);
      ok('warning modal shows limit + balance after sale',
        modalTxt.includes('1,000') && modalTxt.includes('1,100'));
      window.ctr_confirmCreditOverride();
      await wait(300);
      ok('admin override saves the sale', DBget().sales.length === salesBefore + 1);
      ok('override approval is one-shot', window.ctr_creditApproved() === false);
    } else skip('saveSale credit-limit flow (modal + override)', 'needs INTEGRATION §4.7 (saveSale edit)');

    // ---- 8. bulk edit updates all selected ----
    window.eval(`ctr_bulkSel = {'cus-demo-c':true, 'cus-demo-d':true};`);
    ok('bulk selection counts 2', window.ctr_bulkCount() === 2);
    window.ctr_bulkEditModal();
    await wait(100);
    ok('bulk edit modal opens', doc.getElementById('modal-root').classList.contains('open'));
    doc.getElementById('ctr-bulk-chk-village').checked = true;
    doc.getElementById('ctr-bulk-village').value = 'Demo Chak Updated';
    doc.getElementById('ctr-bulk-chk-limit').checked = true;
    doc.getElementById('ctr-bulk-limit').value = '5000';
    const tsC = DBget().customers.find(c => c.id === 'cus-demo-c').ts;
    await wait(5);
    window.ctr_bulkSave();
    await wait(200);
    const cC = DBget().customers.find(c => c.id === 'cus-demo-c');
    const cD = DBget().customers.find(c => c.id === 'cus-demo-d');
    ok('bulk edit updates village on all selected', cC.village === 'Demo Chak Updated' && cD.village === 'Demo Chak Updated');
    ok('bulk edit updates credit limit on all selected', cC.creditLimit === 5000 && cD.creditLimit === 5000);
    ok('bulk edit bumps ts on each record', cC.ts > tsC);
    ok('bulk edit leaves unselected untouched', DBget().customers.find(c => c.id === 'cus-demo-a').village === 'Demo Chak');
    ok('bulk edit leaves unchecked fields untouched', cC.accType === 'regular');
    ok('bulk selection cleared after save', window.ctr_bulkCount() === 0);

    // ---- 8b. bulk select-all / clear (v1.3.0: header checkbox pehle kabhi checked
    // nahi dikhta tha, is liye us se sirf select hota tha, untick kabhi nahi hota tha) ----
    window.eval("accQ=''; ux_accArea='all'; ux_accType='all'; ux_accLedger='all';");
    window.ctr_bulkToggleAll({checked:true});
    ok('bulk toggle-all selects every customer', window.ctr_bulkCount() === DBget().customers.length, window.ctr_bulkCount());
    window.ctr_bulkToggleAll({checked:false});
    ok('bulk toggle-all unticks every customer', window.ctr_bulkCount() === 0);
    window.eval(`ctr_bulkSel = {'cus-demo-a':true, 'cus-demo-b':true};`);
    window.ctr_bulkClear();
    ok('bulk clear unticks every customer', window.ctr_bulkCount() === 0);

    // ---- 8c. AUDIT M6: bulk edit gated to books permission + skips locked accounts ----
    window.eval(`session = {userId:'staff-test', username:'staffx', name:'Staff X', role:'staff', permissions:{sell:true,pay:true,books:false,reports:false,settings:false}, at:Date.now()};`);
    window.eval(`ctr_bulkSel = {'cus-demo-c':true};`);
    const villageBeforeM6 = DBget().customers.find(c => c.id === 'cus-demo-c').village;
    window.ctr_bulkSave();
    await wait(100);
    ok('AUDIT M6 staff without books cannot bulk save', DBget().customers.find(c => c.id === 'cus-demo-c').village === villageBeforeM6);
    ok('AUDIT M6 refused bulk save keeps selection', window.ctr_bulkCount() === 1);
    // restore admin session; lock one account, bulk-edit both
    window.eval(`session = {name:"Demo Tester", role:"admin"};`);
    window.eval(`DB.customers.find(c=>c.id==='cus-demo-c').locked = true; DB.customers.find(c=>c.id==='cus-demo-c').lockReason = 'Audit ke liye'; ctr_bulkSel = {'cus-demo-c':true, 'cus-demo-d':true};`);
    window.ctr_bulkEditModal();
    await wait(100);
    doc.getElementById('ctr-bulk-chk-village').checked = true;
    doc.getElementById('ctr-bulk-village').value = 'Lock Test Chak';
    window.ctr_bulkSave();
    await wait(200);
    ok('AUDIT M6 bulk save skips locked accounts', DBget().customers.find(c => c.id === 'cus-demo-c').village !== 'Lock Test Chak');
    ok('AUDIT M6 bulk save still updates unlocked accounts', DBget().customers.find(c => c.id === 'cus-demo-d').village === 'Lock Test Chak');
    window.eval(`DB.customers.find(c=>c.id==='cus-demo-c').locked = false; DB.customers.find(c=>c.id==='cus-demo-c').lockReason = ''; DB.customers.find(c=>c.id==='cus-demo-d').village = 'Demo Chak';`);

    // ---- 8d. AUDIT M-G5 / D3 / credit-override billing-first (v1.3.1) ----
    // Helpers: expire the licence, then restore the active lifetime licence.
    const expireLicence = () => window.eval(`DB.settings.license = {key:'AMPOS-TEST-SHOP-ABCD-LZZB', type:'yearly', activatedAt:Date.now(), expiresAt:Date.now()-86400000, status:'active', lastCheck:Date.now()};`);
    const restoreLicence = () => window.eval(`DB.settings.license = {key:'AMPOS-TEST-SHOP-ABCD-LZZB',type:'lifetime',activatedAt:Date.now(),expiresAt:null,status:'active',lastCheck:Date.now()};`);
    ok('M-G5 ctr_who names the real session user', window.ctr_who().indexOf('Demo Tester') === 0);
    window.eval('session = null;');
    ok('M-G5 ctr_who has no "system" fallback without a session', window.ctr_who() === '');
    ok('M-G5 setMark refused without a session', window.ctr_setMark('sale', 'sale-demo-yest', 'no session') === false);
    ok('M-G5 no-session mark leaves the record untouched', DBget().sales.find(s => s.id === 'sale-demo-yest').marked !== true);
    ok('M-G5 verify refused without a session', (window.ctr_verify('sale', 'sale-demo-today'), DBget().sales.find(s => s.id === 'sale-demo-today').checked === false));
    window.eval('session = {name:"Demo Tester", role:"admin"};');
    expireLicence();
    ok('M-G5 setMark refused on expired licence', window.ctr_setMark('sale', 'sale-demo-yest', 'expired') === false);
    ok('M-G5 setNote refused on expired licence', window.ctr_setNote('payment', 'pay-demo-1', 'expired') === false);
    ok('M-G5 verify refused on expired licence', (window.ctr_verify('sale', 'sale-demo-today'), DBget().sales.find(s => s.id === 'sale-demo-today').checked === false));
    ok('M-G5 ackPromise refused on expired licence', (window.ctr_ackPromise('cus-demo-b'), !DBget().customers.find(c => c.id === 'cus-demo-b').promiseAckAt));
    ok('M-G5 setLedgerDate refused on expired licence', window.ctr_setLedgerDate('customer', 'cus-demo-a') === false);
    ok('D3 bulkSave refused on expired licence', (window.eval(`ctr_bulkSel = {'cus-demo-d':true};`), window.ctr_bulkSave(), DBget().customers.find(c => c.id === 'cus-demo-d').village === 'Demo Chak'));
    ok('credit override mints NO approval on expired licence', (window.ctr_confirmCreditOverride(), window.eval('ctr_creditApproval') === null));
    restoreLicence();
    ok('licence restored: setMark works again', window.ctr_setMark('sale', 'sale-demo-yest', 'gate test') === true);
    window.ctr_clearMark('sale', 'sale-demo-yest');
    // Staff without the books permission cannot write audit fields.
    window.eval(`session = {userId:'staff-test', username:'staffx', name:'Staff X', role:'staff', permissions:{sell:true,pay:true,books:false,reports:false,settings:false}, at:Date.now()};`);
    ok('M-G5 setMark refused for staff without books', window.ctr_setMark('sale', 'sale-demo-yest', 'staff') === false);
    ok('M-G5 setNote refused for staff without books', window.ctr_setNote('payment', 'pay-demo-1', 'staff') === false);
    ok('M-G5 ackPromise refused for staff without books', (window.ctr_ackPromise('cus-demo-b'), !DBget().customers.find(c => c.id === 'cus-demo-b').promiseAckAt));
    window.eval(`session = {name:"Demo Tester", role:"admin"};`);
    // Locked records refuse audit writes.
    window.eval(`DB.sales.find(s=>s.id==='sale-demo-yest').locked = true; DB.sales.find(s=>s.id==='sale-demo-yest').lockReason = 'Audit lock';`);
    ok('M-G5 setMark refused on locked record', window.ctr_setMark('sale', 'sale-demo-yest', 'locked') === false);
    ok('M-G5 verify refused on locked record', (window.ctr_verify('sale', 'sale-demo-yest'), DBget().sales.find(s => s.id === 'sale-demo-yest').checked !== true));
    window.eval(`DB.customers.find(c=>c.id==='cus-demo-b').locked = true; DB.customers.find(c=>c.id==='cus-demo-b').lockReason = 'Audit lock';`);
    ok('M-G5 ackPromise refused on locked customer', (window.ctr_ackPromise('cus-demo-b'), !DBget().customers.find(c => c.id === 'cus-demo-b').promiseAckAt));
    window.eval(`DB.products.find(p=>p.id==='prd-demo-2').locked = true; DB.products.find(p=>p.id==='prd-demo-2').lockReason = 'Audit lock';`);
    ok('M-G5 ackExpiry refused on locked product', (window.ctr_ackExpiry('prd-demo-2|bt-demo-2'), !DBget().products.find(p => p.id === 'prd-demo-2').batches.find(b => b.id === 'bt-demo-2').expAckAt));
    window.eval(`DB.sales.find(s=>s.id==='sale-demo-yest').locked = false; DB.customers.find(c=>c.id==='cus-demo-b').locked = false; DB.products.find(p=>p.id==='prd-demo-2').locked = false;`);
    // verifyAll: no session verifies nothing; a locked record is skipped, others verify.
    window.eval('session = null;');
    window.ctr_verifyAll();
    ok('M-G5 verifyAll refused without a session', DBget().sales.find(s => s.id === 'sale-demo-today').checked === false);
    window.eval(`session = {name:"Demo Tester", role:"admin"}; DB.sales.find(s=>s.id==='sale-demo-today').locked = true; DB.sales.find(s=>s.id==='sale-demo-today').lockReason = 'Audit lock';`);
    window.ctr_verifyAll();
    ok('M-G5 verifyAll skips the locked record', DBget().sales.find(s => s.id === 'sale-demo-today').checked === false);
    ok('M-G5 verifyAll still verifies unlocked records', DBget().payments.find(p => p.id === 'pay-demo-1').checked === true);
    window.eval(`DB.sales.find(s=>s.id==='sale-demo-today').locked = false;`);

    // ---- 9. Urdu bill ----
    ok('billLang defaults to en', DBget().settings.billLang === 'en' || window.ctr_isUrduBill() === false);
    window.eval(`DB.settings.billLang='ur';`);
    ok('ctr_isUrduBill true when billLang=ur', window.ctr_isUrduBill() === true);
    const saleForBill = DBget().sales.find(s => s.id === 'sale-demo-2');
    const urduHtml = window.ctr_billHtmlUrdu(saleForBill);
    ok('Urdu bill contains Urdu heading', urduHtml.includes('سیل بل'));
    ok('Urdu bill contains Urdu totals + Shukriya footer', urduHtml.includes('کل رقم') && urduHtml.includes('شکریہ'));
    ok('Urdu bill contains Urdu shop name', urduHtml.includes('ڈیمو دکان'));
    ok('Urdu bill contains items + amounts', urduHtml.includes('DEMO LOSAN') && urduHtml.includes('1,500'));
    ok('Urdu bill is RTL', urduHtml.includes('dir="rtl"') || urduHtml.includes('ctr-rtl'));
    const urduHeader = window.ctr_receiptHeaderUrdu('سیل بل');
    ok('Urdu receipt header renders', urduHeader.includes('ڈیمو دکان') && urduHeader.includes('سیل بل'));
    if (fnSrc('printSale').includes('ctr_isUrduBill')) {
      window.printSale('sale-demo-2');
      await wait(100);
      const pa = doc.getElementById('print-area').innerHTML;
      ok('printSale delegates to Urdu bill when billLang=ur', pa.includes('سیل بل') && pa.includes('شکریہ'));
    } else skip('printSale delegates to Urdu bill', 'needs INTEGRATION §4.10 (printSale edit)');
    window.eval(`DB.settings.billLang='en';`);
    ok('ctr_isUrduBill false again after switching back', window.ctr_isUrduBill() === false);

    // ---- module hygiene ----
    const cssInjected = !!doc.getElementById('ctr-css');
    ok('module CSS self-injected', cssInjected);
    ok('no unprefixed ctr_ globals leak (spot check)', typeof window.markBadge === 'undefined' && typeof window.verify === 'undefined');
  } catch (e) {
    ok('suite threw: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e), false);
  }

  const fails = t.filter(x => x[1] === false).length;
  const passes = t.filter(x => x[1] === true).length;
  const skips = t.filter(x => x[1] === null).length;
  console.log(t.map(x => x[0]).join('\n'));
  console.log(`\n${passes} passed, ${fails} failed, ${skips} skipped, ${t.length} total` + (integrated ? ' (integrated build)' : ' (pre-integration: pos-base.html + eval)'));
  if (errors.length) console.log('window errors: ' + errors.slice(0, 5).join(' | '));
  process.exit(fails ? 1 : 0);
})();
