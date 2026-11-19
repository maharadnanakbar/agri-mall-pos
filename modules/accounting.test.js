/* WS2 Accounting & Reports — headless DOM tests (test-frontend.js style).
   Run AFTER integration (module inlined into src/index.html via build.py),
   or point AC_TEST_HTML at a simulated build (pos-base.html + surgical
   edits + modules/accounting.js inlined) to verify before integration:
     AC_TEST_HTML=/tmp/ac-built.html node modules/accounting.test.js
   All fixtures use obviously fake names. Run: node modules/accounting.test.js
   (requires jsdom — same dependency as test-frontend.js). */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const htmlPath = process.env.AC_TEST_HTML || path.join(__dirname, '..', 'src', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf-8');
const errors = [];

const dom = new JSDOM(html, {
  url: 'file://' + htmlPath,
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
const doc = window.document;
const DBget = () => window.eval('typeof DB!=="undefined" ? DB : null');
const ev = code => window.eval(code);
function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
const fmtD = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const D0 = fmtD(new Date());
const D1 = fmtD(new Date(Date.now() - 86400000));
const D2 = fmtD(new Date(Date.now() - 2 * 86400000));
const D3 = fmtD(new Date(Date.now() + 3 * 86400000));
const D5 = fmtD(new Date(Date.now() + 5 * 86400000));

(async () => {
  await wait(2500);
  const t = [];
  const ok = (name, cond, extra) => { t.push([(cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''), !!cond]); };

  try {
    ok('module loaded (ac_vAccounting exists)', typeof window.ac_vAccounting === 'function');
    ok('module loaded (ac_chequeAlerts exists)', typeof window.ac_chequeAlerts === 'function');
    ok('module loaded (ac_trialBalance exists)', typeof window.ac_trialBalance === 'function');
    if (typeof window.ac_vAccounting !== 'function') throw new Error('accounting module not inlined in ' + htmlPath);

    // login as admin
    doc.getElementById('login-name').value = 'Shop Owner';
    doc.getElementById('login-pin').value = '1234';
    window.doLogin();
    await wait(400);
    ok('admin login ok', ev('session && session.role') === 'admin');
    ok('accounting in sidebar nav', !!doc.getElementById('nav-accounting'));

    // ---------- fixtures (obviously fake) ----------
    const push = (coll, obj) => ev('DB.' + coll + '.push(' + JSON.stringify(obj) + ')');
    push('products', { id: 'ac-prd-fert', name: 'Demo Fertilizer', sku: 'DEMO-FERT', category: 'Fertilizer', manufacturer: 'Demo Company', unit: 'bag', cost: 1000, price: 1500, stock: 10, batches: [{ bid: 'b1', qty: 10, cost: 1000, expiry: '2027-12-31', origQty: 10 }], alertQty: 5, active: true, ts: Date.now() });
    push('products', { id: 'ac-prd-pest', name: 'Demo Pesticide', sku: 'DEMO-PEST', category: 'Pesticide', manufacturer: 'Demo Agro', unit: 'bottle', cost: 500, price: 800, stock: 20, batches: [{ bid: 'b2', qty: 20, cost: 500, expiry: '2027-06-30', origQty: 20 }], alertQty: 5, active: true, ts: Date.now() });
    push('products', { id: 'ac-prd-seed', name: 'Demo Seed', sku: 'DEMO-SEED', category: 'Seed', manufacturer: 'Demo Seeds', unit: 'kg', cost: 100, price: 150, stock: 100, batches: [{ bid: 'b3', qty: 100, cost: 100, expiry: '2027-12-31', origQty: 100 }], alertQty: 5, active: true, ts: Date.now() });
    push('customers', { id: 'ac-cus-a', name: 'Demo Customer A', phone: '0300-0000001', village: 'Demo Chak 1', accType: 'regular', ledgerType: 'regular', creditLimit: 0, markupRate: 0, seasonCloses: [], opening: 0, openingDir: 'owed', ts: Date.now() });
    push('customers', { id: 'ac-cus-b', name: 'Demo Customer B', phone: '0300-0000002', village: 'Demo Chak 2', accType: 'credit', ledgerType: 'season', creditLimit: 0, markupRate: 0, seasonCloses: [], opening: 1000, openingDir: 'owed', ts: Date.now() });
    push('suppliers', { id: 'ac-sup-1', name: 'Demo Supplier', phone: '0300-0000003', village: 'Demo Chak 1', opening: 0, openingDir: 'owed', ts: Date.now() });
    push('sales', { id: 'ac-sale-1', no: 'INV-TEST-0001', date: D1, ts: Date.now() - 80000, customerId: 'ac-cus-a', customerName: 'Demo Customer A', walkin: false, walkinPhone: '', items: [{ pid: 'ac-prd-fert', name: 'Demo Fertilizer', qty: 2, unit: 'bag', rate: 1500, cost: 1000, amount: 3000 }], subtotal: 3000, discount: 0, discPct: 0, total: 3000, paid: 2000, due: 1000, cashPaid: 2000, method: 'credit', by: 'admin', cashier: 'Shop Owner' });
    push('sales', { id: 'ac-sale-2', no: 'INV-TEST-0002', date: D0, ts: Date.now() - 70000, customerId: null, customerName: 'Walk-in', walkin: true, walkinPhone: '', items: [{ pid: 'ac-prd-pest', name: 'Demo Pesticide', qty: 1, unit: 'bottle', rate: 800, cost: 500, amount: 800 }], subtotal: 800, discount: 0, discPct: 0, total: 800, paid: 800, due: 0, cashPaid: 800, method: 'cash', by: 'admin', cashier: 'Shop Owner' });
    push('sales', { id: 'ac-sale-3', no: 'INV-TEST-0003', date: D0, ts: Date.now() - 60000, customerId: 'ac-cus-b', customerName: 'Demo Customer B', walkin: false, walkinPhone: '', items: [{ pid: 'ac-prd-seed', name: 'Demo Seed', qty: 4, unit: 'kg', rate: 150, cost: 100, amount: 600 }], subtotal: 600, discount: 0, discPct: 0, total: 600, paid: 0, due: 600, cashPaid: 0, method: 'credit', by: 'admin', cashier: 'Shop Owner' });
    push('purchases', { id: 'ac-pur-1', date: D1, ts: Date.now() - 90000, supplier: 'Demo Supplier', phone: '', invoiceRef: 'GRN-TEST-1', driver: {}, items: [{ name: 'Demo Fertilizer', qty: 5, unit: 'bag', cost: 1000, amount: 5000, recQty: 5, batchIds: [] }], goodsTotal: 5000, freight: 0, labour: 0, otherCost: 0, landed: 0, total: 5000, advance: 1000, balance: 4000, status: 'received' });
    push('payments', { id: 'ac-pay-1', no: 'RCPT-TEST-1', date: D1, ts: Date.now() - 50000, type: 'in', kind: 'customer', accountId: 'ac-cus-a', accountName: 'Demo Customer A', amount: 1000, method: 'cash', status: 'cleared', category: '', expFor: '', ref: '', purpose: '', notes: '' });
    push('payments', { id: 'ac-pay-2', no: 'RCPT-TEST-2', date: D0, ts: Date.now() - 40000, type: 'out', kind: 'customer', accountId: null, accountName: '', amount: 500, method: 'cash', status: 'cleared', category: 'Transport', expFor: 'Shop', ref: '', purpose: '', notes: '' });
    push('payments', { id: 'ac-pay-3', no: 'RCPT-TEST-3', date: D0, ts: Date.now() - 30000, type: 'out', kind: 'customer', accountId: null, accountName: '', amount: 300, method: 'cash', status: 'cleared', category: 'Groceries', expFor: 'Home', ref: '', purpose: '', notes: '' });
    push('payments', { id: 'ac-pay-4', no: 'RCPT-TEST-4', date: D2, ts: Date.now() - 200000, type: 'out', kind: 'customer', accountId: null, accountName: '', amount: 2000, method: 'cash', status: 'cleared', category: 'Dasti Advance', expFor: '', ref: '', purpose: '', notes: '' });
    push('payments', { id: 'ac-pay-5', no: 'RCPT-TEST-5', date: D1, ts: Date.now() - 100000, type: 'in', kind: 'customer', accountId: null, accountName: '', amount: 500, method: 'cash', status: 'cleared', category: 'Dasti Advance', expFor: '', ref: '', purpose: '', notes: '' });

    // baseline balances (hand-computed):
    // A: 0 opening + 1000 due − 1000 paid = 0 ; B: 1000 opening + 600 due = 1600
    // Supplier: 5000 − 1000 advance = 4000
    // Cash: 0 + cashPaid(2000+800) + cash in(1000+500) − cash out(500+300+2000) − advance 1000 = 500
    const balA = () => ev('custBalance(custById("ac-cus-a"))');
    const balB = () => ev('custBalance(custById("ac-cus-b"))');
    const balS = () => ev('supBalance(supById("ac-sup-1"))');
    ok('baseline custBalance A = 0', balA() === 0, 'got ' + balA());
    ok('baseline custBalance B = 1600', balB() === 1600, 'got ' + balB());
    ok('baseline supBalance = 4000', balS() === 4000, 'got ' + balS());
    ok('baseline cashInHand = 500', ev('cashInHand()') === 500, 'got ' + ev('cashInHand()'));
    ok('ac_cashAsOf(today) equals cashInHand()', ev('ac_cashAsOf("' + D0 + '")') === ev('cashInHand()'));

    // ---------- cash book ----------
    const cb0 = ev('ac_cashBookData("' + D0 + '")');
    ok('cash book D0 opening = 500', cb0.opening === 500, 'got ' + cb0.opening);
    ok('cash book D0 in = 800 (walk-in sale)', cb0.inTotal === 800, 'got ' + cb0.inTotal);
    ok('cash book D0 out = 800 (500 shop + 300 home)', cb0.outTotal === 800, 'got ' + cb0.outTotal);
    ok('cash book closing = opening + in − out', cb0.closing === cb0.opening + cb0.inTotal - cb0.outTotal && cb0.closing === 500, 'got ' + cb0.closing);
    const cb1 = ev('ac_cashBookData("' + D1 + '")');
    ok('cash book D1 opening = 0 + ... = -2000 (dasti out D2)', cb1.opening === -2000, 'got ' + cb1.opening);
    ok('cash book D1 closing = 500', cb1.closing === 500, 'got ' + cb1.closing);

    // ---------- day book ----------
    const db0 = ev('ac_dayBookData("' + D0 + '")');
    ok('day book D0 cash sale = 800', db0.cashSale === 800, 'got ' + db0.cashSale);
    ok('day book D0 credit sale = 600', db0.creditSale === 600, 'got ' + db0.creditSale);
    ok('day book D0 purchase = 0', db0.purchaseTotal === 0);
    ok('day book D0 payIn = 0, payOut = 800', db0.payIn === 0 && db0.payOut === 800, 'in=' + db0.payIn + ' out=' + db0.payOut);
    ok('day book D0 shopExp 500 / homeExp 300', db0.shopExp === 500 && db0.homeExp === 300);
    ok('day book D0 closing cash = 500', db0.closingCash === 500, 'got ' + db0.closingCash);
    ok('day book D0 has 4 events (2 sales + 2 payments)', db0.events.length === 4, 'got ' + db0.events.length);
    const db1 = ev('ac_dayBookData("' + D1 + '")');
    ok('day book D1 credit sale = 3000, purchase = 5000', db1.creditSale === 3000 && db1.purchaseTotal === 5000);
    ok('day book D1 payIn excludes Dasti return (1000)', db1.payIn === 1000, 'got ' + db1.payIn);
    ok('day book D1 closing cash = 500', db1.closingCash === 500, 'got ' + db1.closingCash);

    // ---------- trial balance / balance sheet / P&L (before cheques/journals) ----------
    // As of D0: cash 500 + stock 30000 + recv 1600 + dasti 1500 = 33600 debits;
    // credits: payable 4000 + capital plug 29600.
    const tb0 = ev('ac_trialBalance("' + D0 + '")');
    ok('trial balance balances (debits = credits)', tb0.balanced && tb0.totalD === tb0.totalC, 'D=' + tb0.totalD + ' C=' + tb0.totalC);
    ok('trial balance total = 33600', tb0.totalD === 33600, 'got ' + tb0.totalD);
    ok('trial balance capital plug = 29600', tb0.plug === 29600, 'got ' + tb0.plug);
    const tb1 = ev('ac_trialBalance("' + D1 + '")');
    ok('trial balance as of D1 balances', tb1.balanced, 'D=' + tb1.totalD + ' C=' + tb1.totalC);
    ok('trial balance as of D1 total = 33900 (stock reconstructed)', tb1.totalD === 33900, 'got ' + tb1.totalD);
    const bs0 = ev('ac_balanceSheet("' + D0 + '")');
    ok('balance sheet balances (A = L + E)', bs0.balanced && bs0.totalA === 33600 && bs0.totalL === 4000 && bs0.equity === 29600,
      'A=' + bs0.totalA + ' L=' + bs0.totalL + ' E=' + bs0.equity);
    ok('balance sheet net profit to date = 1000', bs0.netProfitToDate === 1000, 'got ' + bs0.netProfitToDate);
    const plAll = ev('ac_plData("' + D2 + '","' + D0 + '")');
    ok('P&L sales 4400 / COGS 2900 / gross 1500', plAll.salesTotal === 4400 && plAll.cogs === 2900 && plAll.gross === 1500,
      'sales=' + plAll.salesTotal + ' cogs=' + plAll.cogs + ' gross=' + plAll.gross);
    ok('P&L net = gross − shop exp (1500−500=1000), home NOT deducted', plAll.net === 1000 && plAll.homeExp === 300, 'net=' + plAll.net);
    const pl0 = ev('ac_plData("' + D0 + '","' + D0 + '")');
    ok('P&L today: sales 1400, gross 500, net 0', pl0.salesTotal === 1400 && pl0.gross === 500 && pl0.net === 0,
      'sales=' + pl0.salesTotal + ' gross=' + pl0.gross + ' net=' + pl0.net);

    // ---------- profit sheets ----------
    const pg = ev('ac_profitGroups("' + D2 + '","' + D0 + '")');
    const byKey = (arr, k) => arr.find(r => r.key === k);
    ok('profit by company: Demo Company 1000', byKey(pg.byCompany, 'Demo Company') && byKey(pg.byCompany, 'Demo Company').profit === 1000);
    ok('profit by company: Demo Agro 300, Demo Seeds 200',
      byKey(pg.byCompany, 'Demo Agro').profit === 300 && byKey(pg.byCompany, 'Demo Seeds').profit === 200);
    ok('profit by category: Fertilizer 1000 / Pesticide 300 / Seed 200',
      byKey(pg.byCategory, 'Fertilizer').profit === 1000 && byKey(pg.byCategory, 'Pesticide').profit === 300 && byKey(pg.byCategory, 'Seed').profit === 200);
    ok('profit by party: A 1000 / B 200 / Walk-in 300',
      byKey(pg.byParty, 'ac-cus-a').profit === 1000 && byKey(pg.byParty, 'ac-cus-b').profit === 200 && byKey(pg.byParty, 'walkin:Walk-in').profit === 300);
    ok('company profits reconcile to gross profit 1500',
      pg.byCompany.reduce((a, r) => a + r.profit, 0) === 1500);
    ok('category profits reconcile to gross profit 1500',
      pg.byCategory.reduce((a, r) => a + r.profit, 0) === 1500);
    ok('profit margin: Demo Company 33.3%',
      byKey(pg.byCompany, 'Demo Company').margin === 33.3, 'got ' + byKey(pg.byCompany, 'Demo Company').margin);

    // ---------- area ledger ----------
    ev('ac_areaSort="amount"; ac_areaFilter="all"; ac_areaType="all"; ac_areaQ=""; ac_areaZero=false;');
    const al = ev('ac_areaLedgerData()');
    ok('area ledger: 2 areas', al.groups.length === 2, 'got ' + al.groups.length);
    ok('area ledger sorted by amount: Demo Chak 1 (4000) first', al.groups[0].area === 'Demo Chak 1' && al.groups[0].total === 4000,
      'first=' + al.groups[0].area + ' ' + al.groups[0].total);
    ok('area ledger hides zero balance (A=0) by default', al.count === 2, 'got ' + al.count);
    ev('ac_areaZero=true;');
    ok('area ledger shows zero balances when toggled', ev('ac_areaLedgerData()').count === 3);
    ev('ac_areaZero=false; ac_areaFilter="Demo Chak 2";');
    const al2 = ev('ac_areaLedgerData()');
    ok('area ledger filter by area: only Demo Chak 2 / B 1600', al2.groups.length === 1 && al2.count === 1 && al2.total === 1600);
    ev('ac_areaFilter="all"; ac_areaSort="name";');
    const al3 = ev('ac_areaLedgerData()');
    ok('area ledger sort by name works', al3.groups[0].rows[0].name === 'Demo Customer B' || al3.groups[1].rows[0].name === 'Demo Customer B');
    ev('ac_areaQ="Demo Supplier"; ac_areaSort="amount";');
    ok('area ledger search finds supplier only', ev('ac_areaLedgerData()').count === 1);
    ev('ac_areaQ="";');

    // ---------- payable / receivable ----------
    ev('ac_prTab="recv"; ac_prAccType="all"; ac_prLedgerType="all"; ac_prArea="all"; ac_prQ="";');
    const prR = ev('ac_payRecvData()');
    ok('receivable: only B 1600', prR.rows.length === 1 && prR.total === 1600, 'rows=' + prR.rows.length + ' total=' + prR.total);
    ev('ac_prAccType="credit";');
    ok('receivable filter accType=credit keeps B', ev('ac_payRecvData()').rows.length === 1);
    ev('ac_prAccType="regular";');
    ok('receivable filter accType=regular empties', ev('ac_payRecvData()').rows.length === 0);
    ev('ac_prAccType="all"; ac_prLedgerType="season";');
    ok('receivable filter ledgerType=season keeps B', ev('ac_payRecvData()').rows.length === 1);
    ev('ac_prLedgerType="all"; ac_prArea="Demo Chak 1";');
    ok('receivable filter area=Demo Chak 1 empties', ev('ac_payRecvData()').rows.length === 0);
    ev('ac_prArea="all"; ac_prTab="pay";');
    const prP = ev('ac_payRecvData()');
    ok('payable: supplier 4000', prP.rows.length === 1 && prP.total === 4000);
    ev('ac_prTab="adv";');
    ok('advances view empty at baseline', ev('ac_payRecvData()').rows.length === 0);
    ev('ac_prTab="recv";');

    // ---------- profit analysis ----------
    const pa = ev('ac_profitAnalysisData("' + D2 + '","' + D0 + '")');
    ok('profit analysis net = 1000', pa.pl.net === 1000);
    ok('profit analysis: 3 categories, 3 products', pa.byCategory.length === 3 && pa.byProduct.length === 3);
    ok('profit analysis top product = Demo Fertilizer (1000)', pa.byProduct[0].name === 'Demo Fertilizer' && pa.byProduct[0].profit === 1000);

    // ---------- cheques ----------
    const openChq = (type, partyId, bank, no, amt, issue, due) => {
      window.ac_openCheque();
      const tsel = doc.getElementById('ac-cq-type');
      tsel.value = type;
      tsel.dispatchEvent(new window.Event('change', { bubbles: true }));
      doc.getElementById('ac-cq-party').value = partyId;
      doc.getElementById('ac-cq-bank').value = bank;
      doc.getElementById('ac-cq-no').value = no;
      doc.getElementById('ac-cq-amt').value = String(amt);
      doc.getElementById('ac-cq-issue').value = issue;
      doc.getElementById('ac-cq-due').value = due;
      window.ac_saveCheque();
    };
    // (a) customer cheque 600, due in 3 days — pending
    openChq('customer', 'ac-cus-b', 'Demo Bank', 'CHQ-001', 600, D0, D3);
    const chq1 = DBget().cheques.find(c => c.chequeNo === 'CHQ-001');
    ok('cheque saved as pending', !!chq1 && chq1.status === 'pending' && chq1.direction === 'in', chq1 && chq1.status);
    const pay1 = DBget().payments.find(p => p.id === (chq1 && chq1.linkedPaymentId));
    ok('cheque creates linked payment (cheque/pending)', !!pay1 && pay1.method === 'cheque' && pay1.status === 'pending' && pay1.amount === 600);
    ok('pending cheque reduces khata at once (B 1600→1000)', balB() === 1000, 'got ' + balB());
    ok('pending cheque does NOT touch cash (still 500)', ev('cashInHand()') === 500);
    const alerts1 = ev('ac_chequeAlerts()');
    ok('due-soon alert lists the cheque', alerts1.dueSoon.some(c => c.chequeNo === 'CHQ-001') && alerts1.overdue.length === 0);
    // (b) clear it
    window.ac_clearCheque(chq1.id);
    ok('cheque cleared', DBget().cheques.find(c => c.id === chq1.id).status === 'cleared');
    ok('clearing clears the linked payment', DBget().payments.find(p => p.id === chq1.linkedPaymentId).status === 'cleared');
    ok('khata unchanged by clearing (B still 1000)', balB() === 1000);
    ok('cleared cheque lands in derived bank balance (+600)', ev('ac_bankBalanceAsOf("' + D0 + '")') === 600, 'got ' + ev('ac_bankBalanceAsOf("' + D0 + '")'));
    // (c) overdue cheque + bounce reversal
    openChq('customer', 'ac-cus-a', 'Demo Bank', 'CHQ-002', 500, D1, D1);
    const chq2 = DBget().cheques.find(c => c.chequeNo === 'CHQ-002');
    ok('overdue cheque in alerts', ev('ac_chequeAlerts()').overdue.some(c => c.chequeNo === 'CHQ-002'));
    ok('pending cheque makes A advance (−500)', balA() === -500, 'got ' + balA());
    const pay2id = chq2.linkedPaymentId;
    window.ac_bounceCheque(chq2.id);
    ok('bounced cheque status', DBget().cheques.find(c => c.id === chq2.id).status === 'bounced');
    ok('bounce deletes linked payment (reversal)', !DBget().payments.some(p => p.id === pay2id));
    ok('bounce restores khata (A back to 0)', balA() === 0, 'got ' + balA());
    ok('bounce leaves a tombstone', DBget().deleted.some(d => d.id === pay2id));
    // (d) supplier cheque + return
    openChq('supplier', 'ac-sup-1', 'Demo Bank', 'CHQ-003', 1000, D0, D5);
    const chq3 = DBget().cheques.find(c => c.chequeNo === 'CHQ-003');
    ok('supplier cheque is OUT', !!chq3 && chq3.direction === 'out');
    ok('supplier cheque reduces payable (4000→3000)', balS() === 3000, 'got ' + balS());
    window.ac_returnCheque(chq3.id);
    ok('returned cheque restores payable (→4000)', balS() === 4000 && DBget().cheques.find(c => c.id === chq3.id).status === 'returned');
    // (e) deleting the linked payment directly returns the cheque (delPayment hook)
    openChq('customer', 'ac-cus-b', 'Demo Bank', 'CHQ-004', 200, D0, D3);
    const chq4 = DBget().cheques.find(c => c.chequeNo === 'CHQ-004');
    window.delPayment(chq4.linkedPaymentId);
    await wait(100);
    ok('delPayment on linked payment returns the cheque', DBget().cheques.find(c => c.id === chq4.id).status === 'returned');
    ok('khata restored after direct payment delete (B 1000)', balB() === 1000, 'got ' + balB());
    // (f) trial balance WITH a pending cheque still balances
    openChq('customer', 'ac-cus-b', 'Demo Bank', 'CHQ-005', 400, D0, D3);
    const tbC = ev('ac_trialBalance("' + D0 + '")');
    ok('trial balance still balances with pending cheque', tbC.balanced && tbC.totalD === tbC.totalC, 'D=' + tbC.totalD + ' C=' + tbC.totalC);
    ok('trial balance shows cheques-in-hand 400', tbC.debits.some(x => x.label.indexOf('Cheques in hand') >= 0 && x.amount === 400));
    ok('trial balance total unchanged by pending cheque (33600)', tbC.totalD === 33600, 'got ' + tbC.totalD);
    window.ac_delCheque(DBget().cheques.find(c => c.chequeNo === 'CHQ-005').id);
    ok('deleting pending cheque restores khata (B 1000)', balB() === 1000, 'got ' + balB());

    // ---------- journals ----------
    const openJrn = (from, to, amt, note) => {
      window.ac_openJournal();
      doc.getElementById('ac-jr-from').value = from;
      doc.getElementById('ac-jr-to').value = to;
      doc.getElementById('ac-jr-amt').value = String(amt);
      doc.getElementById('ac-jr-note').value = note;
      window.ac_saveJournal();
    };
    // (a) party-to-party: B → A 700
    const bA0 = balA(), bB0 = balB();
    openJrn('ac-cus-b', 'ac-cus-a', 700, 'Test transfer B to A');
    const j1 = DBget().journals.find(j => j.note === 'Test transfer B to A');
    ok('journal saved', !!j1);
    ok('journal moves BOTH balances (B −700, A +700)', balB() === bB0 - 700 && balA() === bA0 + 700, 'A=' + balA() + ' B=' + balB());
    ok('journal appears in A ledger (khataEntries)', ev('khataEntries(custById("ac-cus-a"))').some(e => (e.d || '').indexOf('Journal transfer') >= 0));
    ok('journal appears in B ledger (khataEntries)', ev('khataEntries(custById("ac-cus-b"))').some(e => (e.d || '').indexOf('Journal transfer') >= 0));
    ok('khata running balance still ends at custBalance (A)',
      ev('khataEntries(custById("ac-cus-a"))').reduce((a, e) => a + (Number(e.debit) || 0) - (Number(e.credit) || 0), 0) === balA());
    window.ac_delJournal(j1.id);
    ok('deleting journal restores both balances', balA() === bA0 && balB() === bB0, 'A=' + balA() + ' B=' + balB());
    // (b) CASH → customer: cash out, customer balance up
    const cash0 = ev('cashInHand()');
    openJrn('CASH', 'ac-cus-a', 300, 'Test cash to A');
    const j2 = DBget().journals.find(j => j.note === 'Test cash to A');
    ok('CASH journal reduces cashInHand by 300', ev('cashInHand()') === cash0 - 300, 'got ' + ev('cashInHand()'));
    ok('CASH journal raises customer balance by 300', balA() === bA0 + 300);
    window.ac_delJournal(j2.id);
    ok('deleting CASH journal restores cash + balance', ev('cashInHand()') === cash0 && balA() === bA0);
    // (c) supplier → CASH: payable down, cash up
    const s0 = balS();
    openJrn('ac-sup-1', 'CASH', 400, 'Test supplier to cash');
    const j3 = DBget().journals.find(j => j.note === 'Test supplier to cash');
    ok('supplier→CASH journal: payable −400, cash +400', balS() === s0 - 400 && ev('cashInHand()') === cash0 + 400);
    ok('journal appears in supplier ledger (supKhataEntries)', ev('supKhataEntries(supById("ac-sup-1"))').some(e => (e.d || '').indexOf('Journal transfer') >= 0));
    ok('supplier khata running balance ends at supBalance',
      ev('supKhataEntries(supById("ac-sup-1"))').reduce((a, e) => a + (Number(e.debit) || 0) - (Number(e.credit) || 0), 0) === balS());
    window.ac_delJournal(j3.id);
    ok('deleting supplier journal restores payable + cash', balS() === s0 && ev('cashInHand()') === cash0);

    // ---------- views render ----------
    window.go('accounting');
    await wait(300);
    ok('accounting hub renders with tab bar', doc.getElementById('view-body').innerHTML.indexOf('Accounting &amp; Reports') >= 0);
    const tabChecks = [
      ['cheques', 'Pending Cheques'], ['journals', 'Journal Entries'], ['cashbook', 'Cash Book'],
      ['daybook', 'Day Book'], ['trial', 'Trial Balance'], ['balancesheet', 'Balance Sheet'],
      ['pl', 'Profit &amp; Loss'], ['profitsheet', 'Profit Sheets'], ['arealedger', 'Area Ledger'],
      ['payrecv', 'Payable / Receivable'], ['profitanalysis', 'Advance Profit Analysis']
    ];
    for (const [tab, needle] of tabChecks) {
      ev('ac_tab="' + tab + '"; render();');
      await wait(60);
      ok('tab renders: ' + tab, doc.getElementById('view-body').innerHTML.indexOf(needle) >= 0);
    }
    // dashboard cheque banner
    ev('ac_tab="cheques";');
    window.go('dashboard');
    await wait(300);
    ok('dashboard shows cheque alert banner (CHQ-001 cleared, none pending — banner hidden)',
      doc.getElementById('view-body').innerHTML.indexOf('Cheques Due') < 0);
    openChq('customer', 'ac-cus-a', 'Demo Bank', 'CHQ-006', 100, D0, D1);
    window.go('dashboard');
    await wait(300);
    ok('dashboard shows cheque alert banner when overdue exists',
      doc.getElementById('view-body').innerHTML.indexOf('Cheques Due') >= 0);
    window.ac_bounceCheque(DBget().cheques.find(c => c.chequeNo === 'CHQ-006').id);

    // ---------- print paths (window.print stubbed) ----------
    ev('ac_cashDate="' + D0 + '"; ac_printCashBook();');
    ok('print cash book writes print-area', doc.getElementById('print-area').innerHTML.indexOf('CASH BOOK') >= 0);
    ev('ac_dayDate="' + D0 + '"; ac_printDayBook();');
    ok('print day book writes print-area', doc.getElementById('print-area').innerHTML.indexOf('DAY BOOK') >= 0);
    ev('ac_tbDate="' + D0 + '"; ac_printTrial();');
    ok('print trial balance writes print-area', doc.getElementById('print-area').innerHTML.indexOf('TRIAL BALANCE') >= 0);
    ev('ac_printCheques();');
    ok('print cheque register writes print-area', doc.getElementById('print-area').innerHTML.indexOf('CHEQUE REGISTER') >= 0);

    // ---------- staff cannot see accounting ----------
    window.logout();
    await wait(300);
    doc.getElementById('login-name').value = 'Shop Owner';
    window.loginTab('staff');
    doc.getElementById('login-pin').value = '0000';
    window.doLogin();
    await wait(400);
    ok('staff login ok', ev('session && session.role') === 'staff');
    ok('staff nav hides Accounting', !doc.getElementById('nav-accounting'));
    window.go('accounting');
    await wait(200);
    ok('staff go(accounting) redirects to dashboard', ev('currentView') === 'dashboard');
    window.logout();
    await wait(300);
    doc.getElementById('login-name').value = 'Shop Owner';
    window.loginTab('admin');
    doc.getElementById('login-pin').value = '1234';
    window.doLogin();
    await wait(400);
    ok('admin login restores Accounting nav', !!doc.getElementById('nav-accounting'));

    // ---------- cleanup fixtures ----------
    ev('DB.products=DB.products.filter(p=>p.id.indexOf("ac-")!==0);');
    ev('DB.customers=DB.customers.filter(c=>c.id.indexOf("ac-")!==0);');
    ev('DB.suppliers=DB.suppliers.filter(s=>s.id.indexOf("ac-")!==0);');
    ev('DB.sales=DB.sales.filter(s=>s.id.indexOf("ac-")!==0);');
    ev('DB.purchases=DB.purchases.filter(o=>o.id.indexOf("ac-")!==0);');
    ev('DB.payments=DB.payments.filter(p=>p.id.indexOf("ac-")!==0 && !(p.chequeId));');
    ev('DB.cheques=(DB.cheques||[]).filter(c=>c.id.indexOf("ac-")!==0);');
    ev('DB.journals=(DB.journals||[]).filter(j=>j.id.indexOf("ac-")!==0);');
    ok('fixtures cleaned up', !DBget().customers.some(c => c.id.indexOf('ac-') === 0));
  } catch (e) {
    t.push(['FAIL exception: ' + (e && e.stack || e), false]);
  }

  console.log('\n==== ACCOUNTING RESULTS ====');
  let fails = 0;
  for (const [line, passed] of t) { console.log(line); if (!passed) fails++; }
  console.log('==== ' + (t.length - fails) + '/' + t.length + ' passed ====');
  if (errors.length) { console.log('window errors:', errors.slice(0, 5)); fails += errors.length; }
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
