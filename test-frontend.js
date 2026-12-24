/* Headless DOM test for the built Tauri frontend (src/index.html).
   Loads the page in jsdom, runs all scripts, and verifies key behaviors.
   Merged suite: base tests + WS1 warehouse + WS4 counter + WS2 accounting
   + WS3 users + WS5 ux. Each module section resets to a fresh DB
   (DB = seedDB()) and re-logs in as admin, so fixture-count and
   absolute-balance assertions hold. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, 'src', 'index.html'), 'utf-8');
const errors = [];

const dom = new JSDOM(html, {
  url: 'file://' + path.join(__dirname, 'src', 'index.html'),
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  beforeParse(window) {
    window.addEventListener('error', e => errors.push('window.onerror: ' + e.message));
    // stub bits jsdom lacks that v30 might touch
    if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
    if (!window.requestAnimationFrame) window.requestAnimationFrame = cb => setTimeout(cb, 16);
    if (!window.fetch) window.fetch = () => Promise.reject(new Error('offline-test'));
    window.confirm = () => true; // auto-confirm deletes in tests
    window.print = () => {}; // jsdom has no print
  }
});

const { window } = dom;
const DBget = () => window.eval('typeof DB!=="undefined" ? DB : null');
const ev = code => window.eval(code);

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  await wait(2500); // let scripts + login/db init settle

  const t = [];
  const ok = (name, cond, extra) => { t.push([(cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''), !!cond]); };

  try {
    const doc = window.document;
    // ---- integration helpers: fresh DB + admin login per module section ----
    // Phase 4 license: every reset seeds an ACTIVE lifetime licence — the suite
    // tests a licensed shop; unlicensed/expired behaviour is covered in the LIC section.
    const resetDB = () => { window.eval('DB = seedDB(); DB.settings.setupDone = true; DB.settings.shopName = "Test Shop"; DB.settings.license = {key:"AMPOS-TEST-SHOP-ABCD-LZZB",type:"lifetime",activatedAt:Date.now(),expiresAt:null,status:"active",lastCheck:Date.now()}; session = null; saveDB();'); };
    const loginAdmin = async () => {
      window.eval(`Users.createFirstAdmin('1234')`);
      doc.getElementById('login-user').value = 'admin';
      doc.getElementById('login-pass').value = '1234';
      window.doLogin();
      await wait(400);
    };
    ok('DB loaded', !!DBget(), DBget() ? DBget().sales.length + ' sales' : 'no DB');
    ok('clean seed: 0 sales in DB', DBget() && DBget().sales.length === 0, DBget() && DBget().sales.length);
    ok('go() exists', typeof window.go === 'function');
    ok('vDashboard exists', typeof window.vDashboard === 'function');

    // Phase 4 license: the suite tests a LICENSED shop — seed an active lifetime
    // licence, hide the activation screen the boot showed, and run the normal boot.
    window.eval(`DB.settings.license = {key:'AMPOS-TEST-SHOP-ABCD-LZZB',type:'lifetime',activatedAt:Date.now(),expiresAt:null,status:'active',lastCheck:Date.now()}; saveDB();`);
    doc.getElementById('license-screen').classList.add('hidden');
    window.bootAfterLicense();
    ok('licensed shop boots past activation screen', doc.getElementById('license-screen').classList.contains('hidden') && doc.getElementById('setup-screen') && !doc.getElementById('setup-screen').classList.contains('hidden'));

    // WS3: log in as admin (username+password) so the suite tests the full (admin) nav + settings/reports
    window.eval(`Users.createFirstAdmin('1234')`);
    doc.getElementById('login-user').value = 'admin';
    doc.getElementById('login-pass').value = '1234';
    window.doLogin();
    await wait(400);
    ok('admin login sets session with name', window.eval('session && session.role') === 'admin' && window.eval('session && session.name') === 'Admin');

    // v1.3.0: band karke dobara kholo to hamesha LOGIN page — koi auto-restore nahi
    // (22 Nov 2026: desktop WebView sessionStorage ko restart ke baad bhi zinda
    // rakhta tha, is liye app khud hi kabhi ghalat role se khul jata tha.)
    try {
      const bootHtml = fs.readFileSync(path.join(__dirname, 'src', 'index.html'), 'utf-8');
      const adminUser = DBget().users.find(u => u.role === 'admin');
      const snap = JSON.parse(JSON.stringify(DBget()));
      snap.settings.setupDone = true; // warna doosri boot setup screen dikhaye gi
      const dbJson = JSON.stringify(snap);
      const dom2 = new JSDOM(bootHtml, {url:'http://localhost/', runScripts:'dangerously', pretendToBeVisual:true,
        beforeParse(w){
          w.localStorage.setItem('agrimall_pos_v1', dbJson);
          // purani (v1.2.0) admin session — boot ko is se auto-login NAHI karna chahiye
          w.sessionStorage.setItem('pos_user', JSON.stringify({userId:adminUser.id, username:'admin', name:'Admin', role:'admin', permissions:{}, at:Date.now()}));
          w.confirm = () => true; w.print = () => {};
          if (!w.fetch) w.fetch = () => Promise.reject(new Error('offline-test'));
          if (!w.matchMedia) w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
        }});
      const w2 = dom2.window, d2 = w2.document;
      await wait(3000);
      ok('v1.3.0 stale-session boot shows login screen, not dashboard',
        !d2.getElementById('login-screen').classList.contains('hidden') && d2.getElementById('app').classList.contains('hidden'));
      ok('v1.3.0 stale-session boot clears pos_user', w2.sessionStorage.getItem('pos_user') === null);
      d2.getElementById('login-user').value = 'admin';
      d2.getElementById('login-pass').value = '1234';
      w2.doLogin();
      await wait(500);
      ok('v1.3.0 login works after stale-session boot', w2.eval('session && session.role') === 'admin');
      ok('v1.3.0 login does not persist pos_user', w2.sessionStorage.getItem('pos_user') === null);
      dom2.window.close();
    } catch (e2) { ok('v1.3.0 no-restore boot tests: ' + e2.message, false); }

    // v1.3.0: user-defined product categories (add/delete, stock guard)
    try {
      window.eval(`DB.settings.customCategories = [];`);
      ok('v1.3.0 catAdd adds a custom category', window.catAdd('Test Herbs') === true && window.catAll().indexOf('Test Herbs') >= 0);
      ok('v1.3.0 catOptions offers the custom category', window.catOptions('').indexOf('Test Herbs') >= 0);
      ok('v1.3.0 catAdd rejects duplicate (case-insensitive)', window.catAdd('test herbs') === false);
      ok('v1.3.0 catAdd rejects empty name', window.catAdd('   ') === false);
      ok('v1.3.0 catAdd rejects reserved name', window.catAdd('General') === false);
      ok('v1.3.0 catDel blocks standard category', window.catDel('Pesticide') === false && window.catAll().indexOf('Pesticide') >= 0);
      window.eval(`DB.products.push({id:'prd-cat-test',name:'Test Herb Product',sku:'TH-1',category:'Test Herbs',manufacturer:'',unit:'bottle',cost:100,price:150,stock:5,batches:[],alertQty:1,active:true,ts:Date.now()});`);
      ok('v1.3.0 catDel blocks category with stock', window.catDel('Test Herbs') === false && window.catAll().indexOf('Test Herbs') >= 0);
      ok('v1.3.0 category card shows product count for stocked category',
        window.cat_settingsHtml().indexOf('Test Herbs') >= 0 && window.cat_settingsHtml().indexOf('(1 product)') >= 0);
      window.eval(`DB.products = DB.products.filter(p => p.id !== 'prd-cat-test');`);
      ok('v1.3.0 catDel allows empty custom category', window.catDel('Test Herbs') === true && window.catAll().indexOf('Test Herbs') < 0);
      ok('v1.3.0 settings page has categories card', window.vSettings().indexOf('cat-settings-card') >= 0);
      window.eval(`DB.settings.customCategories = [];`);
    } catch (e2) { ok('v1.3.0 category tests: ' + e2.message, false); }

    // SaaS clean seed: test fixtures (fresh install has no data)
    window.eval(`DB.products.push({id:'prd-test-losan',name:'LOSAN SP',sku:'LOSAN-1',category:'Seed',manufacturer:'Test Seeds',unit:'kg',cost:1388,price:1500,stock:10,batches:[{bid:'b1',qty:10,cost:1388,expiry:'2027-12-31',origQty:10}],alertQty:5,active:true,ts:Date.now()});
    DB.products.push({id:'prd-test-pest',name:'TEST PESTICIDE 1L',sku:'PEST-1',category:'Pesticide',manufacturer:'Test Agro',unit:'bottle',cost:500,price:800,stock:20,batches:[{bid:'b2',qty:20,cost:500,expiry:'2027-06-30',origQty:20}],alertQty:5,active:true,ts:Date.now()});
    DB.customers.push({id:'cus-test-1',name:'Test Khan',phone:'0300-1111111',village:'Test Chak',accType:'regular',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:0,ts:Date.now()});
    DB.sales.push({id:'sale-test-1',no:'INV-20261002-0001',date:'2026-10-02',ts:Date.now(),customerId:'cus-test-1',customerName:'Test Khan',walkin:false,walkinPhone:'',items:[{pid:'prd-test-losan',name:'LOSAN SP',qty:2,unit:'kg',rate:1500,cost:1388,amount:3000}],subtotal:3000,discount:0,discPct:0,total:3000,paid:2000,due:1000,cashPaid:2000,method:'credit',by:'admin',cashier:'Shop Owner'});`);

    // dashboard cards (15 expected)
    window.go('dashboard');
    await wait(400);
    const cards = doc.querySelectorAll('#view-body .stat');
    ok('15 dashboard cards rendered', cards.length === 15, 'found ' + cards.length);

    // hide 2 cards via settings, re-render
    DBget().settings = DBget().settings || {};
    DBget().settings.dashHidden = { 'Aaj ka Kharcha': true, 'Expiry Alert (30 din)': true };
    window.go('dashboard');
    await wait(400);
    const cards2 = doc.querySelectorAll('#view-body .stat');
    ok('card hide works (15 -> 13)', cards2.length === 13, 'found ' + cards2.length);
    DBget().settings.dashHidden = {};

    // settings view gets dashboard settings card
    window.go('settings');
    await wait(600);
    const dsCard = doc.getElementById('dash-settings-card');
    ok('dashboard settings card injected', !!dsCard);
    const toggles = doc.querySelectorAll('#dash-settings-card [data-dc]');
    ok('15 card toggles', toggles.length === 15, 'found ' + toggles.length);
    ok('low threshold input', !!doc.getElementById('ds-low'));
    ok('chart days select', !!doc.getElementById('ds-days'));
    ok('recent select', !!doc.getElementById('ds-recent'));

    // saveDashSettings round-trip
    if (dsCard) {
      const cb = doc.querySelector('#dash-settings-card [data-dc="Aaj ka Kharcha"]');
      if (cb) cb.checked = false;
      window.saveDashSettings();
      await wait(200);
      ok('saveDashSettings persists', !!(DBget().settings.dashHidden && DBget().settings.dashHidden['Aaj ka Kharcha']));
      // dashboard reflects it
      window.go('dashboard');
      await wait(400);
      const cards3 = doc.querySelectorAll('#view-body .stat');
      const labels = [...cards3].map(c => c.querySelector('.lbl').textContent.trim());
      ok('hidden card absent on dashboard', !labels.includes('Aaj ka Kharcha'), cards3.length + ' cards');
      DBget().settings.dashHidden = {};
    }

    // chart days patch
    DBget().settings.dashChartDays = 30;
    const dh = window.vDashboard();
    const bars = (dh.match(/class="bar-col"/g) || []).length;
    ok('30-day chart renders 30 bars', bars === 30, 'found ' + bars);
    DBget().settings.dashChartDays = 7;

    // other views render without throwing
    for (const v of ['sales', 'payments', 'inventory', 'purchases', 'reports']) {
      try { window.go(v); await wait(250); ok('view renders: ' + v, doc.getElementById('view-body').innerHTML.length > 100); }
      catch (e) { ok('view renders: ' + v, false, e.message); }
    }

    // status bar + titlebar injections
    ok('statusbar present', !!doc.getElementById('statusbar'));
    window.updateStatusBar();
    ok('statusbar clock set', (doc.getElementById('st-clock').textContent || '').length > 8);
    ok('sidebar on left (like v30 file)', window.getComputedStyle(doc.getElementById('sidebar')).order !== '10');
    const activeNav = doc.querySelector('#nav-dashboard');
    ok('nav-dashboard exists', !!activeNav);

    // bridge did not crash without Tauri
    ok('no Tauri (expected in test)', !window.__TAURI__);

    // --- v1.1 fixes ---
    ok('tauriMaxToggle exists', typeof window.tauriMaxToggle === 'function');
    ok('max button wired to toggle', (doc.getElementById('dtb-max')||{getAttribute:()=>' '}).getAttribute('onclick').indexOf('tauriMaxToggle') >= 0);
    ok('kbd hints on nav tabs', doc.querySelectorAll('.kbd-hint').length >= 9, 'found ' + doc.querySelectorAll('.kbd-hint').length);
    ok('gSearch exists', typeof window.gSearch === 'function');
    window.go('dashboard'); await wait(400);
    ok('dashboard search box rendered', !!doc.getElementById('gsearch'));
    window.gSearch('INV-20261002');
    await wait(200);
    const gsRes = doc.getElementById('gsearch-results');
    ok('global search finds sale', gsRes && gsRes.classList.contains('open') && gsRes.innerHTML.indexOf('INV-20261002') >= 0);
    window.gSearch('losan');
    await wait(200);
    ok('global search finds product', gsRes.innerHTML.toLowerCase().indexOf('losan') >= 0);
    ok('dset responsive CSS present', html.indexOf('.dset-tgl') >= 0 && html.indexOf('.dset-keys') >= 0);
    ok('auto-pull scheduled', html.indexOf('autoPullTick') >= 0 && html.indexOf('setInterval(autoPullTick') >= 0);
    ok('local db persistence wired', html.indexOf('save_local_db') >= 0 && html.indexOf('load_local_db') >= 0);
    ok('shortcuts listener present', html.indexOf('FKEY_VIEWS') >= 0 && html.indexOf("'F1':'dashboard'") >= 0);
    ok('view full-width CSS', html.indexOf('#view{max-width:none') >= 0);
    ok('viewSaleModal exists', typeof window.viewSaleModal === 'function');
    ok('purSearchBox exists', typeof window.purSearchBox === 'function');
    window.go('dashboard'); await wait(500);
    ok('chart day strip added', !!doc.querySelector('.daystrip'), 'cells: ' + doc.querySelectorAll('.daycell').length);
    window.go('purchases'); await wait(400);
    ok('purchases search box injected', !!doc.querySelector('.pur-search'));
    // deep link: sale -> invoice modal
    const s0 = DBget().sales[0];
    window.viewSaleModal(s0.id); await wait(300);
    ok('sale invoice modal opens', doc.getElementById('modal-root').classList.contains('open') && doc.getElementById('modal-root').innerHTML.indexOf(s0.no) >= 0);
    window.closeModal();
    // deep link: customer -> ledger
    const c0 = DBget().customers[0];
    window.gGo('customer', c0.id); await wait(400);
    ok('customer deep-link opens ledger', window.eval('currentView') === 'accounts' && window.eval('viewParam') === c0.id);
    // keyboard nav on search
    window.go('dashboard'); await wait(400);
    const gs = doc.getElementById('gsearch');
    gs.focus(); window.gSearch('inv'); await wait(200);
    doc.dispatchEvent(new window.KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true, cancelable:true}));
    await wait(100);
    ok('search keyboard nav highlights', doc.querySelectorAll('#gsearch-results .gs-item.active').length === 1);
    // Upgrade 1: Recovery view
    window.go('recovery'); await wait(400);
    const recBody = doc.getElementById('view-body').innerHTML;
    ok('recovery view renders', recBody.indexOf('Udhaar Recovery') >= 0 && recBody.indexOf('<table') >= 0);
    ok('recovery in sidebar', !!doc.getElementById('nav-recovery'));
    DBget().settings.shopName = 'Test Shop';
    const wtxt = window.waRecoveryText('Test Khan', 5000);
    ok('recovery WhatsApp Urdu text', wtxt.indexOf('Test Shop') >= 0 && wtxt.indexOf('5,000') >= 0, wtxt.slice(0, 80));
    // Upgrade 2: expiry card function present
    ok('expiry card fn exists', typeof window.enhanceExpiryCard === 'function');
    // Upgrade 3: thermal print
    ok('thermal print fn exists', typeof window.printThermalSale === 'function');
    ok('thermal 80mm CSS', html.indexOf('.receipt.w80') >= 0);
    // v1.3.3: dynamic statusbar version
    ok('statusbar shows v1.3.10-desktop', html.indexOf('v1.3.10-desktop') >= 0 && html.indexOf('__APP_VERSION__') < 0);
    // v1.3.1: cash hides with hideAmounts, no double Rs
    const updFn = (window.updateStatusBar || '').toString();
    ok('statusbar cash respects hideAmounts', updFn.indexOf("'***'") >= 0 && updFn.indexOf('hideAmounts') >= 0);
    ok('no double Rs in statusbar cash', updFn.indexOf("'Rs '+fmt") < 0);
    ok('toggleAmt refreshes statusbar', html.indexOf('_toggleAmt_orig') >= 0);
    // v1.3.1: keyboard layer
    ok('Ctrl+K focuses search', html.indexOf("toLowerCase()==='k'") >= 0);
    ok('Alt+H toggles amounts', html.indexOf("toLowerCase()==='h'") >= 0);
    ok('focus-visible outline CSS', html.indexOf('focus-visible') >= 0);
    ok('modal auto-focus observer', html.indexOf('MutationObserver') >= 0);
    // functional: Ctrl+K focuses #gsearch (dashboard render ke baad)
    try { window.go('dashboard'); } catch (e2) {}
    const gse = doc.getElementById('gsearch');
    if (gse) {
      const ev = new dom.window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true });
      doc.dispatchEvent(ev);
      ok('Ctrl+K focuses global search', doc.activeElement === gse);
    } else ok('Ctrl+K focuses global search (no gsearch in test dom)', false);
    // v1.3.1: shortcut reorganization — Alt+number removed, F-keys the one scheme
    ok('Alt+number branch removed from bridge', html.indexOf('VIEW_KEYS') < 0);
    ok('Alt+H still works (not removed with Alt+number)', html.indexOf("toLowerCase()==='h'") >= 0);
    // functional: Alt+3 / Alt+9 must NOT navigate (used to go to payments/accounts)
    window.go('sales'); await wait(300);
    doc.dispatchEvent(new window.KeyboardEvent('keydown', {key:'3', altKey:true, bubbles:true, cancelable:true}));
    await wait(100);
    ok('Alt+3 does not navigate', window.eval('currentView') === 'sales');
    doc.dispatchEvent(new window.KeyboardEvent('keydown', {key:'9', altKey:true, bubbles:true, cancelable:true}));
    await wait(100);
    ok('Alt+9 does not navigate', window.eval('currentView') === 'sales');
    // functional: F-keys still navigate
    doc.dispatchEvent(new window.KeyboardEvent('keydown', {key:'F2', bubbles:true, cancelable:true}));
    await wait(100);
    ok('F2 navigates to New Sale', window.eval('currentView') === 'newsale');
    doc.dispatchEvent(new window.KeyboardEvent('keydown', {key:'F5', bubbles:true, cancelable:true}));
    await wait(100);
    ok('F5 navigates to Inventory', window.eval('currentView') === 'inventory');
    doc.dispatchEvent(new window.KeyboardEvent('keydown', {key:'F11', bubbles:true, cancelable:true}));
    await wait(100);
    ok('F11 navigates to Recovery', window.eval('currentView') === 'recovery');
    // sidebar F-key badges: every F-key item badged, non-F-key items not
    const _hints = doc.querySelectorAll('.kbd-hint');
    ok('sidebar shows 11 F-key badges', _hints.length === 11, 'found ' + _hints.length);
    const _hint = (id) => { const el = doc.getElementById('nav-'+id); return el ? (el.querySelector('.kbd-hint')||{}).textContent : null; };
    ok('badge F1 Dashboard / F2 New Sale', _hint('dashboard') === 'F1' && _hint('newsale') === 'F2');
    ok('badge F11 Recovery', _hint('recovery') === 'F11');
    ok('no badge on non-F-key items', _hint('warehouse') == null && _hint('logs') == null && _hint('guide') == null);
    // v1.3.2: window drag — mousedown on topbar (not on a button) starts dragging
    // (data-tauri-drag-region hit-testing failed on the owner's PC)
    ok('drag: bridge calls win_start_dragging', html.indexOf("invoke('win_start_dragging')") >= 0);
    window.eval(`window.__TAURI__={core:{invoke:function(cmd){ window.__dragCalls=(window.__dragCalls||[]); window.__dragCalls.push(cmd); return Promise.resolve(); }}}; window.__dragCalls=[];`);
    doc.getElementById('view-title').dispatchEvent(new window.MouseEvent('mousedown', {button:0, bubbles:true, cancelable:true}));
    await wait(50);
    ok('drag: mousedown on topbar title calls win_start_dragging', (window.__dragCalls||[]).indexOf('win_start_dragging') >= 0, 'calls=' + JSON.stringify(window.__dragCalls||[]));
    window.eval(`window.__dragCalls=[];`);
    doc.getElementById('menu-btn').dispatchEvent(new window.MouseEvent('mousedown', {button:0, bubbles:true, cancelable:true}));
    await wait(50);
    ok('drag: mousedown on topbar button does NOT drag', (window.__dragCalls||[]).indexOf('win_start_dragging') < 0, 'calls=' + JSON.stringify(window.__dragCalls||[]));
    window.eval(`window.__dragCalls=[];`);
    doc.getElementById('view-title').dispatchEvent(new window.MouseEvent('mousedown', {button:2, bubbles:true, cancelable:true}));
    await wait(50);
    ok('drag: right-button mousedown does NOT drag', (window.__dragCalls||[]).indexOf('win_start_dragging') < 0, 'calls=' + JSON.stringify(window.__dragCalls||[]));
    window.eval(`window.__dragCalls=[];`);
    doc.getElementById('view-title').dispatchEvent(new window.MouseEvent('mousedown', {button:1, bubbles:true, cancelable:true}));
    await wait(50);
    ok('drag: middle-button mousedown does NOT drag', (window.__dragCalls||[]).indexOf('win_start_dragging') < 0, 'calls=' + JSON.stringify(window.__dragCalls||[]));
    window.eval(`delete window.__TAURI__; delete window.__dragCalls;`);
    // functional: hideAmounts masks statusbar cash (toggleAmt se flip karein — let binding hai)
    try {
      if (!window.eval('hideAmounts')) window.toggleAmt();
      window.updateStatusBar();
      const sc = doc.getElementById('st-cash');
      ok('statusbar cash shows *** when hidden', sc && sc.textContent === '***');
      window.toggleAmt();
      window.updateStatusBar();
      const sc2 = doc.getElementById('st-cash');
      ok('statusbar cash shows Rs again when shown', sc2 && sc2.textContent.indexOf('Rs ') === 0 && sc2.textContent.indexOf('Rs Rs') < 0);
    } catch (e2) { ok('statusbar cash hide functional: ' + e2, false); }
    // v1.3.2: WhatsApp opens in system browser via opener plugin
    ok('waOpen wrapped for Tauri opener', html.indexOf('_waOpen_orig') >= 0 && html.indexOf('plugin:opener|open_url') >= 0);
    // v1.3.0 fix (22 Nov): wrapper must use the bridge invoke() (checks BOTH
    // Tauri globals) — the old __TAURI__-only check never fired because Tauri v2
    // only injects __TAURI_INTERNALS__ (withGlobalTauri off), so the button did nothing.
    // Tauri branch must open WhatsApp Web directly (web.whatsapp.com/send).
    const _waWrap = html.slice(html.indexOf('var _waOpen_orig'), html.indexOf('Modal khulne par'));
    ok('waOpen wrapper uses bridge invoke, not __TAURI__-only', _waWrap.indexOf("invoke('plugin:opener|open_url'") >= 0 && _waWrap.indexOf('window.__TAURI__.core.invoke') < 0);
    ok('waOpen wrapper opens WhatsApp Web directly', _waWrap.indexOf('web.whatsapp.com/send?phone=') >= 0);
    ok('openExternal helper exists for tel:/external links', html.indexOf('function openExternal') >= 0 && html.indexOf("openExternal('tel:+923447113080')") >= 0);
    // v1.3.2: sidebar layout — nav scrolls, foot pinned, never under statusbar
    ok('sidebar nav scroll CSS', html.indexOf('#sidebar nav#nav') >= 0 && html.indexOf('overflow-y:auto') >= 0);
    ok('sidebar foot pinned CSS', html.indexOf('#sidebar .side-foot') >= 0);
    ok('laptop media query hides stamps', html.indexOf('#data-stamp{display:none') >= 0 && html.indexOf('#app-ver{display:none') >= 0);
    // v1.3.3: supplier payments (kind="supplier", supBalance, ledger Pay/Return)
    ok('supBalance fn exists', typeof window.supBalance === 'function');
    try {
      // M-S2: saveDB ab suppliers auto-create nahi karta — fixture khud seed karein.
      if (!DBget().suppliers.length) DBget().suppliers.push({ id: 'sup-test-0', name: 'Test Supplier', phone: '0300-0000000', village: 'Test Chak', opening: 0, openingDir: 'owed', ts: Date.now() });
      const sup0 = DBget().suppliers[0];
      const b0 = window.supBalance(sup0);
      DBget().purchases.push({ id: 'test-pur-1', supplier: sup0.name, total: 33000, advance: 25000, balance: 8000, date: '2026-11-06', ts: Date.now(), items: [], status: 'received' });
      DBget().payments.push({ id: 'test-pay-1', kind: 'supplier', accountId: sup0.id, accountName: sup0.name, type: 'out', amount: 5000, date: '2026-11-06', ts: Date.now(), method: 'cash', status: 'cleared', no: 'TEST-1' });
      const b1 = window.supBalance(sup0);
      ok('supBalance adds purchase bal, subtracts supplier pay', b1 === b0 + 8000 - 5000, 'b0=' + b0 + ' b1=' + b1);
      DBget().payments.push({ id: 'test-pay-2', kind: 'supplier', accountId: sup0.id, accountName: sup0.name, type: 'in', amount: 2000, date: '2026-11-06', ts: Date.now(), method: 'cash', status: 'cleared', no: 'TEST-2' });
      const b2 = window.supBalance(sup0);
      ok('supBalance ADDS supplier return (money back increases payable)', b2 === b1 + 2000, 'b2=' + b2);
      const supAdv = { id: 'test-sup-adv', name: 'Test Supplier Adv', opening: 3000, openingDir: 'advance' };
      DBget().suppliers.push(supAdv);
      ok('supBalance opening advance is negative', window.supBalance(supAdv) === -3000);
      // supplier payment modal: supplier dropdown + no expense fields
      window.openPayment('out', sup0.id, null, 'supplier');
      await wait(200);
      const accSel = doc.getElementById('p-acc');
      ok('supplier payment modal lists suppliers', !!accSel && accSel.innerHTML.indexOf(sup0.name) >= 0);
      ok('supplier payment modal hides expense fields', !doc.getElementById('p-expfor') && !doc.getElementById('p-cat'));
      // functional save stores kind="supplier"
      doc.getElementById('p-amt').value = '1000';
      window.savePayment(false);
      await wait(200);
      const newPay = DBget().payments.find(p => p.kind === 'supplier' && p.accountId === sup0.id && Number(p.amount) === 1000);
      ok('savePayment stores kind supplier', !!newPay, newPay ? newPay.no : 'not found');
      if (newPay) DBget().payments.splice(DBget().payments.indexOf(newPay), 1);
      window.closeModal();
      // supplier ledger shows Pay/Return buttons + payments table (v1.3.0: full page, not modal)
      window.go('suppliers', sup0.id);
      await wait(200);
      const ledHtml = doc.getElementById('view-body').innerHTML;
      ok('supplier ledger has Pay/Return buttons', ledHtml.indexOf('Pay Supplier') >= 0 && ledHtml.indexOf('Payment Return') >= 0);
      ok('supplier ledger shows payments table', ledHtml.indexOf('TEST-1') >= 0 && ledHtml.indexOf('TEST-2') >= 0);
      ok('supplier ledger page has WhatsApp Khata + Back', ledHtml.indexOf('WhatsApp Khata') >= 0 && ledHtml.indexOf('Back') >= 0);
      window.go('suppliers');
      await wait(200);
      // cleanup test records
      DBget().purchases = DBget().purchases.filter(x => x.id !== 'test-pur-1');
      DBget().payments = DBget().payments.filter(x => x.id !== 'test-pay-1' && x.id !== 'test-pay-2');
      DBget().suppliers = DBget().suppliers.filter(x => x.id !== 'test-sup-adv');
    } catch (e2) { ok('supplier payment tests: ' + e2.message, false); }
    // ---- v1.3.4: supplier khata, roles, WhatsApp, Danger Zone, credit ----
    try {
      const sup0 = DBget().suppliers[0];
      const b0 = window.supBalance(sup0);
      DBget().purchases.push({ id: 'test-pur-134', supplier: sup0.name, total: 20000, advance: 12000, balance: 8000, date: '2026-11-07', ts: Date.now(), items: [{ name: 'TEST ITEM', qty: 1, unit: 'bag' }], status: 'received' });
      // kind-less payment (old / phone-made) matched by supplier id
      DBget().payments.push({ id: 'test-pay-134', accountId: sup0.id, accountName: sup0.name, type: 'out', amount: 3000, date: '2026-11-07', ts: Date.now(), method: 'cash', status: 'cleared', no: 'TEST-134' });
      const b1 = window.supBalance(sup0);
      ok('supBalance counts kind-less payment by supplier id', b1 === b0 + 8000 - 3000, 'b0=' + b0 + ' b1=' + b1);
      const ke = window.supKhataEntries(sup0);
      const runBal = ke.reduce((a, e) => a + (Number(e.debit) || 0) - (Number(e.credit) || 0), 0);
      ok('supKhataEntries running balance ends at supBalance', runBal === b1, 'run=' + runBal + ' bal=' + b1);
      ok('totalSupplierDue returns a number', typeof window.totalSupplierDue() === 'number' && window.totalSupplierDue() >= 0);
      window.go('suppliers', sup0.id);
      await wait(200);
      const ledHtml = doc.getElementById('view-body').innerHTML;
      ok('supplier khata table has Balance column + payment', ledHtml.indexOf('Balance') >= 0 && ledHtml.indexOf('TEST-134') >= 0);
      ok('supplier khata has Print Khata button', ledHtml.indexOf('Print Khata') >= 0);
      ok('supplier khata has no customer-only actions', ledHtml.indexOf("openPayment('in','" + sup0.id + "')") < 0 && ledHtml.indexOf('Close Season') < 0);
      window.go('suppliers');
      await wait(200);
      DBget().purchases = DBget().purchases.filter(x => x.id !== 'test-pur-134');
      DBget().payments = DBget().payments.filter(x => x.id !== 'test-pay-134');
    } catch (e2) { ok('v1.3.4 khata tests: ' + e2.message, false); }

    try {
      let opened = null;
      const origOpen = window.open;
      window.open = (url) => { opened = url; return null; };
      window.waOpen('', 'hi');
      ok('waOpen with no phone does not open', opened === null);
      window.waOpen('03001234567', 'hi');
      ok('waOpen with phone opens wa.me link', typeof opened === 'string' && opened.indexOf('wa.me/923001234567') >= 0, opened);
      window.open = origOpen;
    } catch (e2) { ok('v1.3.4 waOpen tests: ' + e2.message, false); }

    // v1.3.0: WhatsApp Ledger (customer + supplier), supplier search, supplier ledger full page
    try {
      const db = DBget();
      db.customers.push({id:'cus-wa-1',name:'WA Farmer',phone:'03001234567',village:'WA Chak',accType:'regular',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:1000,openingDir:'owed',ts:Date.now()});
      db.sales.push({id:'sale-wa-1',no:'INV-WA-1',customerId:'cus-wa-1',customerName:'WA Farmer',date:window.todayStr(),ts:Date.now(),items:[{name:'Urea',qty:2,unit:'bag',rate:2500,amount:5000}],total:5000,paid:2000,due:3000,method:'credit',cashier:'admin'});
      db.payments.push({id:'pay-wa-1',accountId:'cus-wa-1',accountName:'WA Farmer',type:'in',amount:1000,date:window.todayStr(),ts:Date.now(),method:'cash',status:'cleared',no:'RCPT-WA-1'});
      // balance: opening 1000 + sale due 3000 - payment 1000 = 3000
      let opened2 = null;
      const origOpen2 = window.open;
      window.open = (url) => { opened2 = url; return null; };
      window.waCustLedger('cus-wa-1');
      const dec1 = opened2 ? decodeURIComponent(opened2) : '';
      ok('waCustLedger opens WhatsApp to customer', typeof opened2 === 'string' && opened2.indexOf('wa.me/923001234567') >= 0, opened2);
      ok('waCustLedger text has shop, customer, invoice + balance', dec1.indexOf('WA Farmer') >= 0 && dec1.indexOf('INV-WA-1') >= 0 && dec1.indexOf('3,000') >= 0 && dec1.indexOf('udhaar baqi') >= 0, dec1.slice(0, 200));
      db.suppliers.push({id:'sup-wa-1',name:'WA Supplier',phone:'03007654321',address:'',village:'WA City',opening:0,openingDir:'owed',ts:Date.now()});
      db.purchases.push({id:'pur-wa-1',supplier:'WA Supplier',no:'GRN-WA-1',total:10000,advance:4000,balance:6000,date:window.todayStr(),ts:Date.now(),items:[{name:'DAP',qty:2,unit:'bag'}],status:'received'});
      window.waSupLedger('sup-wa-1');
      const dec2 = opened2 ? decodeURIComponent(opened2) : '';
      ok('waSupLedger opens WhatsApp to supplier', typeof opened2 === 'string' && opened2.indexOf('wa.me/923007654321') >= 0, opened2);
      ok('waSupLedger text has supplier, purchase + balance', dec2.indexOf('WA Supplier') >= 0 && dec2.indexOf('GRN-WA-1') >= 0 && dec2.indexOf('6,000') >= 0 && dec2.indexOf('dena hai') >= 0, dec2.slice(0, 200));
      window.open = origOpen2;
      // supplier search filters by name / phone / village
      window.eval("ux_supQ = 'WA Supplier';");
      const f1 = window.ux_supFiltered(db.suppliers);
      ok('supplier search filters by name', f1.length === 1 && f1[0].id === 'sup-wa-1', f1.length);
      window.eval("ux_supQ = '03007654321';");
      ok('supplier search filters by phone', window.ux_supFiltered(db.suppliers).length === 1);
      window.eval("ux_supQ = 'zzz-no-match';");
      ok('supplier search no-match returns empty', window.ux_supFiltered(db.suppliers).length === 0);
      window.eval("ux_supQ = '';");
      // supplier ledger full page (customer ledger jaisa layout, supplier ke apne options)
      window.go('suppliers', 'sup-wa-1');
      await wait(200);
      const supHtml = doc.getElementById('view-body').innerHTML;
      ok('supplier ledger page shows supplier + entries', supHtml.indexOf('WA Supplier') >= 0 && supHtml.indexOf('GRN-WA-1') >= 0);
      ok('supplier ledger page has supplier actions', supHtml.indexOf('Pay Supplier') >= 0 && supHtml.indexOf('Payment Return') >= 0 && supHtml.indexOf('WhatsApp Khata') >= 0 && supHtml.indexOf('WhatsApp Order') >= 0);
      window.go('suppliers');
      await wait(200);
      // customer ledger page has WhatsApp Khata + no supplier-only actions
      window.go('accounts', 'cus-wa-1');
      await wait(200);
      const cusHtml = doc.getElementById('view-body').innerHTML;
      ok('customer ledger page has WhatsApp Khata', cusHtml.indexOf('WhatsApp Khata') >= 0);
      ok('customer ledger page has no supplier-only actions', cusHtml.indexOf('Pay Supplier') < 0 && cusHtml.indexOf('WhatsApp Order') < 0 && cusHtml.indexOf("openPayment('out','cus-wa-1'") < 0);
      window.go('accounts');
      await wait(200);
      // cleanup
      db.customers = db.customers.filter(x => x.id !== 'cus-wa-1');
      db.sales = db.sales.filter(x => x.id !== 'sale-wa-1');
      db.payments = db.payments.filter(x => x.id !== 'pay-wa-1');
      db.suppliers = db.suppliers.filter(x => x.id !== 'sup-wa-1');
      db.purchases = db.purchases.filter(x => x.id !== 'pur-wa-1');
    } catch (e2) { ok('v1.3.0 WhatsApp ledger tests: ' + e2.message, false); }

    try {
      ok('login page shows Developed by credit', (doc.getElementById('login-foot') || { textContent: '' }).textContent.indexOf('Developed by Mahar Adnan Akbar') >= 0);
      ok('sidebar shows Developed by credit', doc.body.innerHTML.indexOf('Developed by Mahar Adnan Akbar') >= 0);
      ok('auto-lock 20 min wired', html.indexOf('20*60*1000') >= 0 && html.indexOf('pos_autolock_parked') >= 0);
      ok('login uses username+password (no PIN field)', !!doc.getElementById('login-user') && !!doc.getElementById('login-pass') && !doc.getElementById('login-pin'));
      ok('wipeAll requires backup + PIN (source)', html.indexOf('backupNowAsync') >= 0 && html.indexOf('wipe-pin') >= 0);
    } catch (e2) { ok('v1.3.4 credit/autolock tests: ' + e2.message, false); }

    try {
      // staff: nav hides admin tabs, delete/wipe blocked, sale edit allowed, logs show name
      window.eval(`Users.createUser({username:'staff1', name:'Staff One', password:'000000', role:'staff'})`);
      window.logout();
      await wait(300);
      doc.getElementById('login-user').value = 'staff1';
      doc.getElementById('login-pass').value = '000000';
      window.doLogin();
      await wait(400);
      ok('staff login sets session role staff', window.eval('session && session.role') === 'staff');
      const navLabels = [...doc.querySelectorAll('.nav-item')].map(e => e.textContent.trim()).join('|');
      ok('staff nav hides Settings/Reports/Logs', navLabels.indexOf('Settings') < 0 && navLabels.indexOf('Reports') < 0 && navLabels.indexOf('Logs') < 0, navLabels);
      ok('staff nav still has Sales + Suppliers', navLabels.indexOf('Sales') >= 0 && navLabels.indexOf('Suppliers') >= 0);
      const staffNavIds = [...doc.querySelectorAll('.nav-item')].map(e => e.id.replace('nav-', '')).join('|');
      ok('staff nav order matches approved v1.3.1 order', staffNavIds === 'dashboard|newsale|sales|payments|inventory|purchases|suppliers|accounts|recovery|warehouse|holds|promises|registers|templedger|recheck|guide', staffNavIds);
      const sale0 = DBget().sales[0];
      const nSales = DBget().sales.length;
      window.delSale(sale0.id);
      ok('staff delSale blocked (sale stays)', DBget().sales.length === nSales && DBget().sales.some(s => s.id === sale0.id));
      window.wipeAll();
      await wait(200);
      ok('staff wipeAll blocked (data stays)', DBget().sales.length === nSales);
      window.editSale(sale0.id);
      await wait(200);
      ok('staff editSale loads draft', window.eval('draft && draft.editSaleId') === sale0.id);
      window.log('Sale edited test', 'INV-TEST');
      const lastLog = DBget().logs[0];
      ok('log shows editor name + role', lastLog && lastLog.user.indexOf('Staff One') >= 0 && lastLog.user.indexOf('staff') >= 0, lastLog && lastLog.user);
      window.logout();
      await wait(300);
      doc.getElementById('login-user').value = 'admin';
      doc.getElementById('login-pass').value = '1234';
      window.doLogin();
      await wait(400);
      ok('admin login restores full nav (23 items)', doc.querySelectorAll('.nav-item').length === 23, 'found ' + doc.querySelectorAll('.nav-item').length);
      const adminNavIds = [...doc.querySelectorAll('.nav-item')].map(e => e.id.replace('nav-', '')).join('|');
      ok('admin nav order matches approved v1.3.1 order', adminNavIds === 'dashboard|newsale|sales|payments|inventory|purchases|suppliers|accounts|recovery|warehouse|holds|promises|reports|registers|accounting|templedger|recheck|logs|users|loginhistory|sysinfo|settings|guide', adminNavIds);
      doc.getElementById('nav-newsale').click();
      await wait(200);
      ok('sidebar New Sale opens New Sale view', window.eval('currentView') === 'newsale');
      window.go('dashboard');
      await wait(100);
    } catch (e2) { ok('v1.3.4 roles tests: ' + e2.message, false); }

    try {
      const navEl = doc.querySelector('#sidebar nav#nav');
      const navCss = navEl ? dom.window.getComputedStyle(navEl) : null;
      ok('nav computed overflow-y auto', !!navCss && navCss.overflowY === 'auto');
      const sbEl = doc.getElementById('sidebar');
      const sbCss = sbEl ? dom.window.getComputedStyle(sbEl) : null;
      ok('sidebar computed overflow hidden', !!sbCss && sbCss.overflow === 'hidden');
    } catch (e2) { ok('sidebar layout functional: ' + e2, false); }

    // ---- v1.3.5: ts bumps so sync keeps edits (sale OFF, purchase receive/return/adjust) ----
    try {
      // (a) toggleProductActive flips active AND bumps ts
      const prodA = DBget().products[0];
      const oldTsA = Date.now() - 100000;
      prodA.ts = oldTsA; prodA.active = true;
      window.toggleProductActive(prodA.id);
      ok('toggleProductActive sets active=false', prodA.active === false);
      ok('toggleProductActive bumps p.ts', Number(prodA.ts) > oldTsA, 'ts=' + prodA.ts + ' old=' + oldTsA);
      window.toggleProductActive(prodA.id); // restore ON
      ok('toggleProductActive back to ON', prodA.active === true);

      // (b) simulated sheet merge: stale sheet copy (active=true, old ts) must NOT revert local sale-OFF
      const prodB = DBget().products[1];
      prodB.ts = Date.now(); prodB.active = false;
      const remote135 = { products: [Object.assign({}, prodB, { active: true, ts: prodB.ts - 5000 })], sales: [], payments: [], purchases: [], customers: [], suppliers: [], holds: [], parked: [], tempLedger: [], logs: [], deleted: [] };
      window.mergeSheetDB(remote135, Date.now());
      const afterB = DBget().products.find(p => p.id === prodB.id);
      ok('mergeSheetDB keeps local sale-OFF over stale sheet ON', afterB && afterB.active === false, 'active=' + (afterB && afterB.active));
      afterB.active = true; // restore

      // (b2) v1.3.10: device-local Drive settings sync merge me kabhi na mitein
      // (24 Dec 2026 PC bug: path save -> sync load -> path+checkbox khaali)
      DBget().settings.driveFolderPath = 'G:\\My Drive\\Akbar Sons POS Shop Data';
      DBget().settings.driveDaily = true;
      DBget().settings.lastDriveAt = 123456789;
      DBget().savedAt = Date.now() - 60000;
      const remoteDrive = { products: [], sales: [], payments: [], purchases: [], customers: [], suppliers: [], holds: [], parked: [], tempLedger: [], logs: [], deleted: [],
        settings: { shopName: DBget().settings.shopName, driveFolderPath: '', driveDaily: false, lastDriveAt: null, billLang: 'ur' } };
      window.mergeSheetDB(remoteDrive, Date.now());
      ok('v1.3.10 merge: local driveFolderPath barkarar', DBget().settings.driveFolderPath === 'G:\\My Drive\\Akbar Sons POS Shop Data', DBget().settings.driveFolderPath);
      ok('v1.3.10 merge: driveDaily checkbox barkarar', DBget().settings.driveDaily === true);
      ok('v1.3.10 merge: lastDriveAt barkarar', DBget().settings.lastDriveAt === 123456789);
      ok('v1.3.10 merge: shared setting (billLang) remote se aayi', DBget().settings.billLang === 'ur');
      DBget().settings.billLang = 'en'; DBget().settings.driveFolderPath = ''; DBget().settings.driveDaily = false; DBget().settings.lastDriveAt = null;

      // (c) doReceive / doPurchaseReturn bump purchase ts
      DBget().products.unshift({ id: 'test-prd-135', ts: Date.now(), name: 'TEST TS ITEM', sku: 'SKU-TEST135', category: 'General', manufacturer: 'TEST', unit: 'kg', cost: 100, price: 120, stock: 0, batches: [], alertQty: 5, batchNo: '', mfg: '', exp: '', notes: '', active: true });
      const purTs = Date.now() - 100000;
      DBget().purchases.unshift({ id: 'test-pur-135', date: '2026-11-08', ts: purTs, supplier: 'TEST', phone: '', invoiceRef: '', driver: {}, items: [{ name: 'TEST TS ITEM', qty: 10, unit: 'kg', cost: 100, amount: 1000, recQty: 0, batchIds: [] }], goodsTotal: 1000, freight: 0, labour: 0, otherCost: 0, landed: 0, total: 1000, advance: 0, balance: 1000, status: 'ordered' });
      const mkIn = (id, val) => { const el = doc.createElement('input'); el.id = id; el.value = val; doc.body.appendChild(el); return el; };
      mkIn('rc-0', '4');
      window.doReceive('test-pur-135');
      let purC = DBget().purchases.find(x => x.id === 'test-pur-135');
      ok('doReceive receives qty', purC && Number(purC.items[0].recQty) === 4, 'recQty=' + (purC && purC.items[0].recQty));
      ok('doReceive bumps purchase ts', purC && Number(purC.ts) > purTs, 'ts=' + (purC && purC.ts) + ' old=' + purTs);
      const tsAfterRecv = Number(purC.ts);
      mkIn('pr-0', '2');
      mkIn('prr-0', 'Damaged');
      window.doPurchaseReturn('test-pur-135');
      purC = DBget().purchases.find(x => x.id === 'test-pur-135');
      ok('doPurchaseReturn reduces recQty', purC && Number(purC.items[0].recQty) === 2, 'recQty=' + (purC && purC.items[0].recQty));
      ok('doPurchaseReturn bumps purchase ts', purC && Number(purC.ts) > tsAfterRecv, 'ts=' + (purC && purC.ts) + ' prev=' + tsAfterRecv);
      ['rc-0', 'pr-0', 'prr-0'].forEach(id => { const el = doc.getElementById(id); if (el) el.remove(); });
      DBget().purchases = DBget().purchases.filter(x => x.id !== 'test-pur-135');
      DBget().products = DBget().products.filter(x => x.id !== 'test-prd-135');

      // SaaS clean seed: supplier + payment fixtures for the ts-bump tests
      if(!DBget().suppliers.length) DBget().suppliers.push({id:'sup-test-1',name:'Test Supplier',phone:'0300-2222222',village:'',opening:0,ts:Date.now()});
      if(!DBget().payments.length) DBget().payments.push({id:'pay-test-1',date:'2026-11-08',ts:Date.now(),kind:'in',accountId:'cus-test-1',accountName:'Test Khan',amount:1000,method:'cash',status:'cleared',category:'',ref:'',notes:''});
      // (d) savePurchase edit (ordered purchase) bumps ts via the real edit form
      const supD = DBget().suppliers[0];
      const purEditTs = Date.now() - 100000;
      DBget().purchases.unshift({ id: 'test-pur-135e', date: '2026-11-08', ts: purEditTs, supplier: supD.name, phone: supD.phone || '', invoiceRef: '', driver: { name: '', phone: '', vehicle: '' }, items: [{ name: 'TEST TS ITEM', qty: 5, unit: 'kg', cost: 100, amount: 500, recQty: 0, batchIds: [] }], goodsTotal: 500, freight: 0, labour: 0, otherCost: 0, landed: 0, total: 500, advance: 0, balance: 500, status: 'ordered' });
      window.editPurchase('test-pur-135e');
      await wait(200);
      window.savePurchase();
      const purE = DBget().purchases.find(x => x.id === 'test-pur-135e');
      ok('savePurchase edit bumps purchase ts', purE && Number(purE.ts) > purEditTs, 'ts=' + (purE && purE.ts) + ' old=' + purEditTs);
      DBget().purchases = DBget().purchases.filter(x => x.id !== 'test-pur-135e');

      // saveSupplier edit bumps ts via the real edit form
      const supE = DBget().suppliers[0];
      const supTs = Date.now() - 100000;
      supE.ts = supTs;
      window.openSupplier(supE.id);
      await wait(200);
      window.saveSupplier(supE.id);
      ok('saveSupplier edit bumps supplier ts', Number(supE.ts) > supTs, 'ts=' + supE.ts + ' old=' + supTs);

      // savePayment edit bumps ts via the real edit form
      const payF = DBget().payments[0];
      const payTs = Date.now() - 100000;
      payF.ts = payTs;
      window.editPayment(payF.id);
      await wait(200);
      window.savePayment(false);
      ok('savePayment edit bumps payment ts', Number(payF.ts) > payTs, 'ts=' + payF.ts + ' old=' + payTs);
    } catch (e2) { ok('v1.3.5 ts-bump tests: ' + e2.message, false); }

    // ---- v1.3.5: duplicate customer prevention (saveAccount) ----
    try {
      const setAcc = (name, phone, village) => {
        doc.getElementById('a-name').value = name;
        doc.getElementById('a-phone').value = phone;
        doc.getElementById('a-village').value = village;
      };
      const nCust = () => DBget().customers.length;
      // base customer (direct DB insert, bypassing saveAccount) to duplicate against
      DBget().customers.unshift({ id: 'test-cus-base', name: 'TEST BASE', phone: '03039998888', village: 'TestVillage', address: '', cnic: '', guarantor: '', accType: 'regular', ledgerType: 'regular', creditLimit: 0, promiseDate: '', markupRate: 0, opening: 0, openingDir: 'owed', notes: '' });
      // (a) same phone blocked, count does not grow
      const n0 = nCust();
      window.openAccount();
      await wait(200);
      setAcc('TEST DUP', '03039998888', 'OtherVillage');
      window.saveAccount('');
      ok('saveAccount blocks duplicate phone', nCust() === n0 && !DBget().customers.some(c => c.name === 'TEST DUP'), 'count=' + nCust() + ' before=' + n0);
      // (b) same phone in other formats detected
      window.openAccount();
      await wait(200);
      setAcc('TEST DUP2', '0303-9998888', 'OtherVillage');
      window.saveAccount('');
      ok('saveAccount blocks dashed phone variant', nCust() === n0 && !DBget().customers.some(c => c.name === 'TEST DUP2'));
      window.openAccount();
      await wait(200);
      setAcc('TEST DUP3', '+92 303 9998888', 'OtherVillage');
      window.saveAccount('');
      ok('saveAccount blocks +92 phone variant', nCust() === n0 && !DBget().customers.some(c => c.name === 'TEST DUP3'));
      // (c) editing a customer to another customer's phone is blocked
      DBget().customers.unshift({ id: 'test-cus-other', name: 'TEST OTHER', phone: '03037776666', village: 'OtherVillage', address: '', cnic: '', guarantor: '', accType: 'regular', ledgerType: 'regular', creditLimit: 0, promiseDate: '', markupRate: 0, opening: 0, openingDir: 'owed', notes: '' });
      const n1 = nCust();
      window.openAccount('test-cus-other');
      await wait(200);
      setAcc('TEST OTHER', '03039998888', 'OtherVillage');
      window.saveAccount('test-cus-other');
      const otherAfter = DBget().customers.find(c => c.id === 'test-cus-other');
      ok('saveAccount edit to another phone blocked', nCust() === n1 && otherAfter && otherAfter.phone === '03037776666', 'phone=' + (otherAfter && otherAfter.phone));
      // (d) genuinely new phone/name allowed
      window.openAccount();
      await wait(200);
      setAcc('TEST NEW ONE', '03031112222', 'NewVillage');
      window.saveAccount('');
      const newOne = DBget().customers.find(c => c.name === 'TEST NEW ONE');
      ok('saveAccount allows genuinely new phone', !!newOne && newOne.phone === '03031112222' && nCust() === n1 + 1, 'count=' + nCust());
      // cleanup
      DBget().customers = DBget().customers.filter(c => ['test-cus-base', 'test-cus-other'].indexOf(c.id) < 0 && c.name !== 'TEST NEW ONE');
    } catch (e2) { ok('v1.3.5 duplicate-account tests: ' + e2.message, false); }

    // ---- v1.3.5 second commit: cheque removal, supplier-rename ts, auto-created supplier ts, dedupe ts ----
    try {
      // (a) cheque removal: no clearCheque, no status dropdown, no cheque method
      ok('clearCheque removed', typeof window.clearCheque === 'undefined');
      window.openPayment('in');
      await wait(200);
      ok('payment form has no #p-status', !doc.getElementById('p-status'));
      const mSel = doc.getElementById('p-method');
      const mVals = mSel ? Array.from(mSel.options).map(o => o.value) : [];
      ok('payment method has no cheque option', mVals.indexOf('cheque') < 0 && mVals.indexOf('cash') >= 0, 'methods=' + mVals.join(','));
      // (b) savePayment creates with status cleared
      const nPay0 = DBget().payments.length;
      doc.getElementById('p-amt').value = '500';
      window.savePayment(false);
      await wait(200);
      const newPay = DBget().payments[0];
      ok('savePayment creates status cleared', !!newPay && newPay.status === 'cleared' && newPay.amount === 500, 'status=' + (newPay && newPay.status));
      DBget().payments = DBget().payments.filter(p => p !== newPay);
      ok('test payment cleaned up', DBget().payments.length === nPay0);
      // (c) payments view: 3 stat cards, no Pending Cheques
      window.go('payments');
      await wait(400);
      const payStats = doc.querySelectorAll('#view-body .stat');
      ok('payments view has 3 stat cards', payStats.length === 3, 'found ' + payStats.length);
      ok('payments view has no Pending Cheques', doc.getElementById('view-body').textContent.indexOf('Pending Cheques') < 0);
    } catch (e2) { ok('v1.3.5 cheque-removal tests: ' + e2.message, false); }

    try {
      // (d) saveSupplier rename bumps matching products' ts
      DBget().suppliers.unshift({ id: 'test-sup-135b', name: 'TEST SUP OLD', phone: '', address: '', notes: '', cnic: '', village: '', guarantor: '', opening: 0, openingDir: 'owed', ts: Date.now() - 100000 });
      const prdTs0 = Date.now() - 100000;
      DBget().products.unshift({ id: 'test-prd-135b', ts: prdTs0, name: 'TEST SUP ITEM', sku: 'SKU-TEST135B', category: 'General', manufacturer: 'TEST SUP OLD', unit: 'kg', cost: 100, price: 120, stock: 0, batches: [], alertQty: 5, batchNo: '', mfg: '', exp: '', notes: '', active: true });
      window.openSupplier('test-sup-135b');
      await wait(200);
      doc.getElementById('sup-name').value = 'TEST SUP NEW';
      window.saveSupplier('test-sup-135b');
      const prdB = DBget().products.find(p => p.id === 'test-prd-135b');
      ok('saveSupplier rename updates product manufacturer', prdB && prdB.manufacturer === 'TEST SUP NEW', 'mfg=' + (prdB && prdB.manufacturer));
      ok('saveSupplier rename bumps product ts', prdB && Number(prdB.ts) > prdTs0, 'ts=' + (prdB && prdB.ts) + ' old=' + prdTs0);
      DBget().suppliers = DBget().suppliers.filter(s => s.id !== 'test-sup-135b');
      DBget().products = DBget().products.filter(p => p.id !== 'test-prd-135b');
    } catch (e2) { ok('v1.3.5 supplier-rename ts tests: ' + e2.message, false); }

    try {
      // (e) savePurchase auto-creates supplier WITH ts
      window.openPurchase();
      await wait(200);
      doc.getElementById('po-iname').value = 'TEST TS ITEM';
      doc.getElementById('po-iqty').value = '1';
      doc.getElementById('po-icost').value = '100';
      window.poAddItem();
      doc.getElementById('po-sup').value = 'TEST NEW SUP 135';
      const recvBox = doc.getElementById('po-recvnow');
      if (recvBox) recvBox.checked = false;
      const nSup0 = DBget().suppliers.length;
      window.savePurchase();
      await wait(200);
      const newSup = DBget().suppliers.find(s => s.name === 'TEST NEW SUP 135');
      ok('savePurchase auto-creates supplier', !!newSup, 'suppliers=' + DBget().suppliers.length + ' before=' + nSup0);
      ok('auto-created supplier has ts', !!newSup && typeof newSup.ts === 'number' && newSup.ts > 0, 'ts=' + (newSup && newSup.ts));
      DBget().suppliers = DBget().suppliers.filter(s => s.name !== 'TEST NEW SUP 135');
      DBget().purchases = DBget().purchases.filter(p => p.supplier !== 'TEST NEW SUP 135');
    } catch (e2) { ok('v1.3.5 auto-created supplier ts tests: ' + e2.message, false); }

    try {
      // (f) dedupeInvoiceNos bumps ts + deterministic (ts, then id)
      const mkSale = (id, ts, no) => ({ id: id, no: no, date: '2026-11-08', ts: ts, customerId: null, customerName: 'Walk-in', walkin: true, walkinPhone: '', items: [], subtotal: 100, discount: 0, discPct: 0, total: 100, paid: 100, due: 0, cashPaid: 100, method: 'cash', by: 'admin', cashier: 'Shop Owner' });
      const tsB0 = Date.now() - 50000;
      DBget().sales.push(mkSale('test-sale-a', Date.now() - 100000, 'INV-TA-0001'));
      DBget().sales.push(mkSale('test-sale-b', tsB0, 'INV-TA-0001'));
      window.dedupeInvoiceNos();
      const sA = DBget().sales.find(s => s.id === 'test-sale-a');
      const sB = DBget().sales.find(s => s.id === 'test-sale-b');
      ok('dedupe keeps earlier sale number', sA && sA.no === 'INV-TA-0001', 'no=' + (sA && sA.no));
      ok('dedupe renumbers later duplicate', sB && sB.no !== 'INV-TA-0001', 'no=' + (sB && sB.no));
      ok('dedupe bumps renumbered sale ts', sB && Number(sB.ts) > tsB0, 'ts=' + (sB && sB.ts) + ' old=' + tsB0);
      // same-ts tie: smaller id keeps the number
      DBget().sales.push(mkSale('test-sale-c', 5000, 'INV-TB-0002'));
      DBget().sales.push(mkSale('test-sale-d', 5000, 'INV-TB-0002'));
      window.dedupeInvoiceNos();
      const sC = DBget().sales.find(s => s.id === 'test-sale-c');
      const sD = DBget().sales.find(s => s.id === 'test-sale-d');
      ok('dedupe same-ts tie keeps smaller id number', sC && sC.no === 'INV-TB-0002', 'no=' + (sC && sC.no));
      ok('dedupe same-ts tie renumbers larger id', sD && sD.no !== 'INV-TB-0002', 'no=' + (sD && sD.no));
      DBget().sales = DBget().sales.filter(s => ['test-sale-a', 'test-sale-b', 'test-sale-c', 'test-sale-d'].indexOf(s.id) < 0);
    } catch (e2) { ok('v1.3.5 dedupe ts tests: ' + e2.message, false); }


  // ================= WS1 — Warehouse / FEFO =================
  try {
    resetDB();
    await loginAdmin();
    // local date helper (todayStr() is local-time based; toISOString would drift)
    const dPlus = n => { const d = new Date(); d.setDate(d.getDate() + n);
      const m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
      return d.getFullYear() + '-' + m + '-' + day; };
    // test() runner forwards to the shared ok() (integration shim dropped:
    // consumeFIFO/availStock/seedDB/migrateDB edits are in the built app)
    const test = (name, fn) => { try { fn(); ok('WS1 ' + name, true); } catch (e) { ok('WS1 ' + name, false, e && e.message || e); } };
    function assert(cond, msg){ if (!cond) throw new Error(msg || 'assert failed'); }
    function eq(a, b, msg){ if (a !== b) throw new Error((msg || '') + ' expected ' + JSON.stringify(b) + ' got ' + JSON.stringify(a)); }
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

  // ---- FEFO ----
  test('FEFO consumes undated batches first, then earliest expiry', () => {
    const p = P('prd-fefo');
    const used = window.consumeFIFO(p, 15);
    eq(used.length, 2, 'used entries');
    eq(used[0].bid, 'bt-noexp', 'first consumed should be undated batch (bt-noexp)');
    eq(used[0].qty, 10, 'first take qty');
    eq(used[1].bid, 'bt-new', 'second consumed should be earliest expiry (bt-new, +10d)');
    eq(used[1].qty, 5, 'second take qty');
    eq(B(p, 'bt-new').qty, 5, 'bt-new remainder');
    assert(B(p, 'bt-noexp') && B(p, 'bt-noexp').qty === 0, 'v1.3.6: emptied batch retained at qty 0 (sync resurrection guard)');
    eq(B(p, 'bt-old').qty, 10, 'later-expiry batch untouched');
  });

  test('FEFO skips expired batches', () => {
    const p = P('prd-fefo');
    // remaining sellable: bt-new 5 + bt-old 10 = 15; expired: bt-exp 6 + godown 4
    const used = window.consumeFIFO(p, 15);
    const usedQty = used.reduce((a, u) => a + u.qty, 0);
    eq(usedQty, 15, 'consumed qty');
    assert(!used.some(u => u.bid === 'bt-exp'), 'expired batch consumed');
    eq(B(p, 'bt-exp').qty, 6, 'expired batch qty changed');
    eq(p.stock, 10, 'stock should be expired-only remainder');
  });

  test('FEFO: expired stock never consumed (only expired left)', () => {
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

  // ---- low stock excludes Sale OFF products (owner: Sale OFF = dead stock, not reorder) ----
  test('low stock excludes Sale OFF products everywhere', () => {
    const doc = window.document;
    window.eval(`DB.products.push(
      {id:'prd-lowoff', name:'TEST LOW OFF', sku:'LOWOFF-1', category:'Pesticide', manufacturer:'Other Test Co', unit:'bottle', cost:200, price:300, stock:0, alertQty:5, active:false, priority:'medium', companyId:'', ts:Date.now(), batches:[]},
      {id:'prd-lowon', name:'TEST LOW ON', sku:'LOWON-1', category:'Pesticide', manufacturer:'Other Test Co', unit:'bottle', cost:200, price:300, stock:0, alertQty:5, active:true, priority:'medium', companyId:'', ts:Date.now(), batches:[]}
    );`);
    // 1. min-stock query
    const ids = window.wh_minStockList(20).map(p => p.id);
    assert(ids.indexOf('prd-lowon') >= 0, 'Sale ON low product missing from min-stock list');
    assert(ids.indexOf('prd-lowoff') < 0, 'Sale OFF product in min-stock list');
    // 2. dashboard low-stock stat count does not move for a Sale OFF product
    const lowCount = () => { const h = window.vDashboard(); const m = h.match(/Low Stock Alert[\s\S]{0,300}?(\d+) items/); return m ? Number(m[1]) : -1; };
    const before = lowCount();
    assert(before >= 0, 'dashboard low-stock stat not found');
    window.eval(`DB.products.push({id:'prd-lowoff2', name:'TEST LOW OFF 2', sku:'LOWOFF-2', category:'Seed', manufacturer:'', unit:'kg', cost:10, price:20, stock:0, alertQty:5, active:false, priority:'low', companyId:'', ts:Date.now(), batches:[]});`);
    eq(lowCount(), before, 'dashboard low-stock count moved for a Sale OFF product');
    // 3. dashDetail lowstock modal
    window.dashDetail('lowstock');
    const modalTxt = doc.getElementById('modal-root').textContent;
    assert(modalTxt.indexOf('TEST LOW ON') >= 0, 'Sale ON product missing from low-stock detail');
    assert(modalTxt.indexOf('TEST LOW OFF') < 0, 'Sale OFF product in low-stock detail');
    window.closeModal();
    // 4. inventory Low stock filter
    window.eval(`invLow=true; go('inventory');`);
    const invTxt = doc.getElementById('view-body').textContent;
    assert(invTxt.indexOf('TEST LOW ON') >= 0, 'Sale ON product missing from inventory low filter');
    assert(invTxt.indexOf('TEST LOW OFF') < 0, 'Sale OFF product in inventory low filter');
    window.eval(`invLow=false; invOff=true; go('inventory');`);
    assert(doc.getElementById('view-body').textContent.indexOf('TEST LOW OFF') >= 0, 'Sale OFF filter no longer shows deactivated products');
    window.eval(`invOff=false; render();`);
    // 5. supplier WhatsApp order excludes Sale OFF
    const origOpen = window.open;
    let opened = null;
    window.open = (url) => { opened = url; return null; };
    window.eval(`DB.suppliers.push({id:'sup-lowtest', name:'Other Test Co', phone:'03001234567', village:'Test', ts:Date.now()});`);
    window.waSupplierOrder('sup-lowtest');
    window.open = origOpen;
    assert(opened && opened.indexOf('wa.me') >= 0, 'supplier order did not open wa.me');
    const msg = decodeURIComponent((opened.split('text=')[1] || ''));
    assert(msg.indexOf('TEST LOW ON') >= 0, 'Sale ON product missing from supplier order');
    assert(msg.indexOf('TEST LOW OFF') < 0, 'Sale OFF product in supplier order');
    // cleanup so later tests see the original fixture
    window.eval(`DB.products = DB.products.filter(p => ['prd-lowoff','prd-lowon','prd-lowoff2'].indexOf(p.id) < 0); DB.suppliers = DB.suppliers.filter(s => s.id !== 'sup-lowtest');`);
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
  } catch (e) { ok('WS1 section threw: ' + (e && e.message || e), false); }

  // ================= WS4 — Counter (recheck / promises / credit) =================
  try {
    resetDB();
    await loginAdmin();
    const fnSrc = name => { try { return window.eval('typeof ' + name + '==="function" ? ' + name + '.toString() : ""'); } catch (e) { return ''; } };
    function dstr(offsetDays) {
      const d = new Date(); d.setDate(d.getDate() + offsetDays);
      const m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
      return d.getFullYear() + '-' + m + '-' + day;
    }
    const TODAY = dstr(0), YEST = dstr(-1), PLUS3 = dstr(3), PLUS10 = dstr(10);
    ok('WS4 module loaded (ctr_vRecheck exists)', typeof window.ctr_vRecheck === 'function');
    ok('WS4 module loaded (ctr_promises exists)', typeof window.ctr_promises === 'function');
    ok('WS4 DB loaded', !!DBget());

    ok('WS4 admin session active', window.eval('session && session.role') === 'admin');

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
    ok('WS4 fixtures seeded', DBget().sales.length >= 6 && DBget().customers.length >= 7);

    // ---- 1. mark / unmark persists + highlights ----
    const tsBefore = DBget().sales.find(s => s.id === 'sale-demo-yest').ts;
    await wait(5);
    ok('WS4 ctr_setMark returns true', window.ctr_setMark('sale', 'sale-demo-yest', 'Rate check karna hai') === true);
    const marked = DBget().sales.find(s => s.id === 'sale-demo-yest');
    ok('WS4 mark persists on record', marked.marked === true && marked.markedReason === 'Rate check karna hai' && !!marked.markedAt && !!marked.markedBy);
    ok('WS4 mark bumps ts (sync)', marked.ts > tsBefore);
    ok('WS4 ctr_markRowAttr returns highlight class', window.ctr_markRowAttr(marked).indexOf('ctr-marked') >= 0);
    ok('WS4 ctr_markBadge shows Marked', window.ctr_markBadge(marked).indexOf('Marked') >= 0);
    ok('WS4 ctr_markedCount counts it', window.ctr_markedCount() >= 1);
    if (fnSrc('vSales').includes('ctr_markRowAttr')) {
      const salesHtml = window.vSales();
      ok('WS4 sales list highlights marked row', salesHtml.includes('ctr-marked') && salesHtml.includes('INV-YEST-0001'));
    } else ok('WS4 sales list highlights marked row', false, 'integration edit missing: needs INTEGRATION §4.11 (vSales edit)');
    window.ctr_clearMark('sale', 'sale-demo-yest');
    const unmarked = DBget().sales.find(s => s.id === 'sale-demo-yest');
    ok('WS4 unmark clears fields', unmarked.marked === false && unmarked.markedReason === '');
    ok('WS4 ctr_markRowAttr empty when unmarked', window.ctr_markRowAttr(unmarked) === '');

    // ---- 2. recheck verify flow ----
    const items0 = window.ctr_recheckItems();
    const hasToday = items0.some(i => i.id === 'sale-demo-today');
    const hasYest = items0.some(i => i.id === 'sale-demo-yest');
    const hasYestOk = items0.some(i => i.id === 'sale-demo-yest-ok');
    const hasPay = items0.some(i => i.id === 'pay-demo-1');
    const hasPur = items0.some(i => i.id === 'pur-demo-1');
    const hasTmp = items0.some(i => i.id === 'tmp-demo-1');
    ok('WS4 recheck lists today sale', hasToday);
    ok('WS4 recheck carries over unverified yesterday sale', hasYest);
    ok('WS4 recheck excludes already-verified yesterday sale', !hasYestOk);
    ok('WS4 recheck lists today payment + purchase + temp entry', hasPay && hasPur && hasTmp);
    ok('WS4 recheck lists due promise row', items0.some(i => i.kind === 'promise' && i.id === 'cus-demo-a'));
    ok('WS4 recheck lists expiring batch row', items0.some(i => i.kind === 'expiry' && String(i.id).indexOf('prd-demo-2') === 0));
    const done0 = items0.filter(i => i.checked).length;
    window.ctr_verify('sale', 'sale-demo-today');
    const vSale = DBget().sales.find(s => s.id === 'sale-demo-today');
    ok('WS4 verify marks checked with by/at', vSale.checked === true && !!vSale.checkedBy && !!vSale.checkedAt);
    const items1 = window.ctr_recheckItems();
    ok('WS4 progress count increases after verify', items1.filter(i => i.checked).length === done0 + 1);
    const recheckHtml = window.ctr_vRecheck();
    ok('WS4 recheck view renders progress', recheckHtml.includes('verified') && recheckHtml.includes('INV-TODAY-0001'));
    window.ctr_verify('sale', 'sale-demo-today'); // toggle back (undo)
    ok('WS4 verify toggles back (undo)', DBget().sales.find(s => s.id === 'sale-demo-today').checked === false);

    // ---- 3. promise list finds due / overdue ----
    const pr = window.ctr_promises();
    ok('WS4 promise list: overdue bucket', pr.overdue.some(r => r.c.id === 'cus-demo-a') && pr.overdue.length === 1, 'overdue=' + pr.overdue.length);
    ok('WS4 promise list: today bucket', pr.today.some(r => r.c.id === 'cus-demo-b') && pr.today.length === 1, 'today=' + pr.today.length);
    ok('WS4 promise list: 7-day bucket', pr.week.some(r => r.c.id === 'cus-demo-c') && pr.week.length === 1, 'week=' + pr.week.length);
    ok('WS4 promise list: +10d excluded', !pr.all.some(r => r.c.id === 'cus-demo-d'));
    ok('WS4 promise list: zero-balance excluded', !pr.all.some(r => r.c.id === 'cus-demo-e'));
    // A owes 900 opening minus the 500 payment-in fixture = 400; B 500; C 300.
    ok('WS4 promise totals add up', pr.totalAmt === 400 + 500 + 300, 'total=' + pr.totalAmt);
    const promHtml = window.ctr_vPromises();
    ok('WS4 promises view renders buckets', promHtml.includes('Demo Farmer A') && promHtml.includes('Overdue'));
    const alertHtml = window.ctr_promiseAlertCard();
    ok('WS4 dashboard promise alert card shows when due', alertHtml.includes('Demo Farmer A') && alertHtml.includes('promises'));
    window.ctr_ackPromise('cus-demo-a');
    const acked = DBget().customers.find(c => c.id === 'cus-demo-a');
    ok('WS4 promise ack stores date-bound ack', !!acked.promiseAckAt && acked.promiseAckFor === YEST);
    ok('WS4 acked promise leaves recheck list', !window.ctr_recheckItems().some(i => i.kind === 'promise' && i.id === 'cus-demo-a'));
    // ack is bound to the promise date: a NEW promise date re-opens follow-up
    window.eval(`DB.customers.find(c=>c.id==='cus-demo-a').promiseDate='${TODAY}';`);
    ok('WS4 new promise date re-opens follow-up', window.ctr_recheckItems().some(i => i.kind === 'promise' && i.id === 'cus-demo-a'));
    window.eval(`DB.customers.find(c=>c.id==='cus-demo-a').promiseDate='${YEST}';`);

    // ---- 4. last rate per party ----
    const hist = window.ctr_lastRates('cus-demo-f', 'prd-demo-1');
    ok('WS4 last rate: 2 transactions found', hist.length === 2, 'found ' + hist.length);
    ok('WS4 last rate: most recent first (1500, INV-20261115-0002)', hist[0] && hist[0].rate === 1500 && hist[0].no === 'INV-20261115-0002');
    ok('WS4 last rate: older second (1400)', hist[1] && hist[1].rate === 1400 && hist[1].no === 'INV-20261101-0001');
    ok('WS4 last rate: other party excluded', !hist.some(h => h.rate === 9999));
    ok('WS4 last rate: unknown party empty', window.ctr_lastRates('cus-demo-g', 'prd-demo-1').length === 1); // G bought once at 9999
    ok('WS4 last rate: unknown product empty', window.ctr_lastRates('cus-demo-f', 'prd-demo-2').length === 0);
    const purHist = window.ctr_lastPurchaseRates('Demo Supplier', 'DEMO LOSAN');
    ok('WS4 last purchase rate found', purHist.length === 1 && purHist[0].rate === 100);
    if (fnSrc('vNewSale').includes('ctr_showLastRate')) {
      ok('WS4 sale form price input has dblclick handler', true);
    } else ok('WS4 sale form price input has dblclick handler', false, 'integration edit missing: needs INTEGRATION §4.5 (vNewSale edit)');

    // ---- 5. ledger note saves + shows ----
    ok('WS4 ctr_setNote returns true', window.ctr_setNote('payment', 'pay-demo-1', 'Rate ka farq tha — tay rate 1,450') === true);
    const noted = DBget().payments.find(p => p.id === 'pay-demo-1');
    ok('WS4 note persists with by/at', noted.note === 'Rate ka farq tha — tay rate 1,450' && !!noted.noteAt && !!noted.noteBy);
    ok('WS4 ctr_noteLine shows note text', window.ctr_noteLine(noted).indexOf('Rate ka farq') >= 0);
    ok('WS4 ctr_noteLine empty without note', window.ctr_noteLine({}) === '');
    if (fnSrc('khataEntries').includes('kind:"sale"')) {
      const ke = window.khataEntries(DBget().customers.find(c => c.id === 'cus-demo-a'));
      ok('WS4 khataEntries carries id+kind', ke.some(e => e.kind === 'payment' && e.id === 'pay-demo-1'));
    } else ok('WS4 khataEntries carries id+kind', false, 'integration edit missing: needs INTEGRATION §4.1 (khataEntries edit)');
    window.ctr_setNote('payment', 'pay-demo-1', '');
    ok('WS4 clearing note empties it', DBget().payments.find(p => p.id === 'pay-demo-1').note === '');

    // ---- 6. tally / ledger dates set ----
    ok('WS4 ctr_setLedgerDate sets today', window.ctr_setLedgerDate('customer', 'cus-demo-a') === true &&
      DBget().customers.find(c => c.id === 'cus-demo-a').lastLedgerDate === TODAY);
    ok('WS4 ctr_setLedgerDate works for supplier', window.ctr_setLedgerDate('supplier', 'sup-demo-1') === true &&
      DBget().suppliers.find(s => s.id === 'sup-demo-1').lastLedgerDate === TODAY);
    window.ctr_doTally('customer', 'cus-demo-a');
    const tallied = DBget().customers.find(c => c.id === 'cus-demo-a');
    ok('WS4 tally sets date + by', tallied.lastTallyDate === TODAY && !!tallied.lastTallyBy);
    ok('WS4 ctr_tallyLine shows both dates', window.ctr_tallyLine(tallied).includes(TODAY.slice(8) + '/') || window.ctr_tallyLine(tallied).includes('Last khata print'));
    ok('WS4 ctr_tallySmall shows dates', window.ctr_tallySmall(tallied).includes('tally'));

    // ---- 7. credit-limit warning ----
    // Demo Farmer A: opening owed 900, payment in 500 => balance 400; limit 1000.
    const balA = window.custBalance(DBget().customers.find(c => c.id === 'cus-demo-a'));
    ok('WS4 fixture balance sane (400)', balA === 400, 'balance=' + balA);
    const over = window.ctr_creditCheck('cus-demo-a', 700, null); // 400+700=1100 > 1000
    ok('WS4 credit check: over limit triggers', over.over === true && over.after === 1100 && over.limit === 1000);
    const under = window.ctr_creditCheck('cus-demo-a', 100, null); // 400+100=500 < 1000
    ok('WS4 credit check: under limit allows', under.over === false && under.after === 500);
    const near = window.ctr_creditCheck('cus-demo-a', 450, null); // 850 = 85% of limit
    ok('WS4 credit check: near limit at 80%+', near.near === true && near.over === false);
    const nolimit = window.ctr_creditCheck('cus-demo-b', 999999, null);
    ok('WS4 credit check: limit 0 never blocks', nolimit.over === false);
    ok('WS4 limit usage bar renders', window.ctr_limitUsageHtml(DBget().customers.find(c => c.id === 'cus-demo-a')).includes('Credit limit usage'));
    ok('WS4 limit badge: no badge when far from limit', window.ctr_limitBadge(DBget().customers.find(c => c.id === 'cus-demo-a')) === '');
    if (fnSrc('saveSale').includes('ctr_creditCheck')) {
      const salesBefore = DBget().sales.length;
      window.eval(`newDraft(); draft.customerId='cus-demo-a'; draft.customerName='Demo Farmer A'; draft.walkin=false; draft.method='credit'; draft.items=[{pid:'prd-demo-1',name:'DEMO LOSAN',unit:'kg',qty:5,rate:140}];`);
      window.saveSale(false);
      await wait(200);
      const modalOpen = doc.getElementById('modal-root').classList.contains('open');
      const modalTxt = doc.getElementById('modal-root').innerHTML;
      ok('WS4 saveSale over limit shows warning modal, sale NOT saved',
        modalOpen && modalTxt.includes('Credit Limit') && DBget().sales.length === salesBefore);
      ok('WS4 warning modal shows limit + balance after sale',
        modalTxt.includes('1,000') && modalTxt.includes('1,100'));
      window.ctr_confirmCreditOverride();
      await wait(300);
      ok('WS4 admin override saves the sale', DBget().sales.length === salesBefore + 1);
      ok('WS4 override approval is one-shot', window.ctr_creditApproved() === false);
    } else ok('WS4 saveSale credit-limit flow (modal + override)', false, 'integration edit missing: needs INTEGRATION §4.7 (saveSale edit)');

    // ---- 8. bulk edit updates all selected ----
    window.eval(`ctr_bulkSel = {'cus-demo-c':true, 'cus-demo-d':true};`);
    ok('WS4 bulk selection counts 2', window.ctr_bulkCount() === 2);
    window.ctr_bulkEditModal();
    await wait(100);
    ok('WS4 bulk edit modal opens', doc.getElementById('modal-root').classList.contains('open'));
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
    ok('WS4 bulk edit updates village on all selected', cC.village === 'Demo Chak Updated' && cD.village === 'Demo Chak Updated');
    ok('WS4 bulk edit updates credit limit on all selected', cC.creditLimit === 5000 && cD.creditLimit === 5000);
    ok('WS4 bulk edit bumps ts on each record', cC.ts > tsC);
    ok('WS4 bulk edit leaves unselected untouched', DBget().customers.find(c => c.id === 'cus-demo-a').village === 'Demo Chak');
    ok('WS4 bulk edit leaves unchecked fields untouched', cC.accType === 'regular');
    ok('WS4 bulk selection cleared after save', window.ctr_bulkCount() === 0);
    // v1.3.0: header checkbox sab select honay par checked dikhe (pehle kabhi nahi dikhta tha)
    window.eval(`ctr_bulkSel = {}; DB.customers.forEach(c => { ctr_bulkSel[c.id] = true; });`);
    ok('WS4 header checkbox shows checked when all selected', window.vAccounts().indexOf('<input type="checkbox" checked onclick="ctr_bulkToggleAll(this)"') >= 0);
    window.eval(`ctr_bulkSel = {};`);
    ok('WS4 header checkbox unchecked when none selected', window.vAccounts().indexOf('<input type="checkbox" checked onclick="ctr_bulkToggleAll(this)"') < 0);
    window.eval(`ctr_bulkSel = {'cus-demo-c':true};`);
    ok('WS4 Clear selection button shows when some selected', window.vAccounts().indexOf('Clear selection') >= 0);
    window.eval(`ctr_bulkSel = {};`);

    // ---- 9. Urdu bill ----
    ok('WS4 billLang defaults to en', DBget().settings.billLang === 'en' || window.ctr_isUrduBill() === false);
    window.eval(`DB.settings.billLang='ur';`);
    ok('WS4 ctr_isUrduBill true when billLang=ur', window.ctr_isUrduBill() === true);
    const saleForBill = DBget().sales.find(s => s.id === 'sale-demo-2');
    const urduHtml = window.ctr_billHtmlUrdu(saleForBill);
    ok('WS4 Urdu bill contains Urdu heading', urduHtml.includes('سیل بل'));
    ok('WS4 Urdu bill contains Urdu totals + Shukriya footer', urduHtml.includes('کل رقم') && urduHtml.includes('شکریہ'));
    ok('WS4 Urdu bill contains Urdu shop name', urduHtml.includes('ڈیمو دکان'));
    ok('WS4 Urdu bill contains items + amounts', urduHtml.includes('DEMO LOSAN') && urduHtml.includes('1,500'));
    ok('WS4 Urdu bill is RTL', urduHtml.includes('dir="rtl"') || urduHtml.includes('ctr-rtl'));
    const urduHeader = window.ctr_receiptHeaderUrdu('سیل بل');
    ok('WS4 Urdu receipt header renders', urduHeader.includes('ڈیمو دکان') && urduHeader.includes('سیل بل'));
    if (fnSrc('printSale').includes('ctr_isUrduBill')) {
      window.printSale('sale-demo-2');
      await wait(100);
      const pa = doc.getElementById('print-area').innerHTML;
      ok('WS4 printSale delegates to Urdu bill when billLang=ur', pa.includes('سیل بل') && pa.includes('شکریہ'));
    } else ok('WS4 printSale delegates to Urdu bill', false, 'integration edit missing: needs INTEGRATION §4.10 (printSale edit)');
    window.eval(`DB.settings.billLang='en';`);
    ok('WS4 ctr_isUrduBill false again after switching back', window.ctr_isUrduBill() === false);

    // ---- module hygiene ----
    const cssInjected = !!doc.getElementById('ctr-css');
    ok('WS4 module CSS self-injected', cssInjected);
    ok('WS4 no unprefixed ctr_ globals leak (spot check)', typeof window.markBadge === 'undefined' && typeof window.verify === 'undefined');
  } catch (e) { ok('WS4 section threw: ' + (e && e.message || e), false); }

  // ================= WS2 — Accounting & Reports =================
  try {
    resetDB();
    await loginAdmin();
    const fmtD = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const D0 = fmtD(new Date());
    const D1 = fmtD(new Date(Date.now() - 86400000));
    const D2 = fmtD(new Date(Date.now() - 2 * 86400000));
    const D3 = fmtD(new Date(Date.now() + 3 * 86400000));
    const D5 = fmtD(new Date(Date.now() + 5 * 86400000));
    ok('WS2 module loaded (ac_vAccounting exists)', typeof window.ac_vAccounting === 'function');
    ok('WS2 module loaded (ac_chequeAlerts exists)', typeof window.ac_chequeAlerts === 'function');
    ok('WS2 module loaded (ac_trialBalance exists)', typeof window.ac_trialBalance === 'function');
    if (typeof window.ac_vAccounting !== 'function') throw new Error('accounting module not inlined in ' + htmlPath);

    ok('WS2 admin login ok', ev('session && session.role') === 'admin');
    ok('WS2 accounting in sidebar nav', !!doc.getElementById('nav-accounting'));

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
    ok('WS2 baseline custBalance A = 0', balA() === 0, 'got ' + balA());
    ok('WS2 baseline custBalance B = 1600', balB() === 1600, 'got ' + balB());
    ok('WS2 baseline supBalance = 4000', balS() === 4000, 'got ' + balS());
    ok('WS2 baseline cashInHand = 500', ev('cashInHand()') === 500, 'got ' + ev('cashInHand()'));
    ok('WS2 ac_cashAsOf(today) equals cashInHand()', ev('ac_cashAsOf("' + D0 + '")') === ev('cashInHand()'));

    // ---------- cash book ----------
    const cb0 = ev('ac_cashBookData("' + D0 + '")');
    ok('WS2 cash book D0 opening = 500', cb0.opening === 500, 'got ' + cb0.opening);
    ok('WS2 cash book D0 in = 800 (walk-in sale)', cb0.inTotal === 800, 'got ' + cb0.inTotal);
    ok('WS2 cash book D0 out = 800 (500 shop + 300 home)', cb0.outTotal === 800, 'got ' + cb0.outTotal);
    ok('WS2 cash book closing = opening + in − out', cb0.closing === cb0.opening + cb0.inTotal - cb0.outTotal && cb0.closing === 500, 'got ' + cb0.closing);
    const cb1 = ev('ac_cashBookData("' + D1 + '")');
    ok('WS2 cash book D1 opening = 0 + ... = -2000 (dasti out D2)', cb1.opening === -2000, 'got ' + cb1.opening);
    ok('WS2 cash book D1 closing = 500', cb1.closing === 500, 'got ' + cb1.closing);

    // ---------- day book ----------
    const db0 = ev('ac_dayBookData("' + D0 + '")');
    ok('WS2 day book D0 cash sale = 800', db0.cashSale === 800, 'got ' + db0.cashSale);
    ok('WS2 day book D0 credit sale = 600', db0.creditSale === 600, 'got ' + db0.creditSale);
    ok('WS2 day book D0 purchase = 0', db0.purchaseTotal === 0);
    ok('WS2 day book D0 payIn = 0, payOut = 800', db0.payIn === 0 && db0.payOut === 800, 'in=' + db0.payIn + ' out=' + db0.payOut);
    ok('WS2 day book D0 shopExp 500 / homeExp 300', db0.shopExp === 500 && db0.homeExp === 300);
    ok('WS2 day book D0 closing cash = 500', db0.closingCash === 500, 'got ' + db0.closingCash);
    ok('WS2 day book D0 has 4 events (2 sales + 2 payments)', db0.events.length === 4, 'got ' + db0.events.length);
    const db1 = ev('ac_dayBookData("' + D1 + '")');
    ok('WS2 day book D1 credit sale = 1000 (udhaar bana, v1.3.5), purchase = 5000', db1.creditSale === 1000 && db1.purchaseTotal === 5000, 'got ' + db1.creditSale);
    ok('WS2 day book D1 payIn excludes Dasti return (1000)', db1.payIn === 1000, 'got ' + db1.payIn);
    ok('WS2 day book D1 closing cash = 500', db1.closingCash === 500, 'got ' + db1.closingCash);

    // ---------- trial balance / balance sheet / P&L (before cheques/journals) ----------
    // As of D0: cash 500 + stock 30000 + recv 1600 + dasti 1500 = 33600 debits;
    // credits: payable 4000 + capital plug 29600.
    const tb0 = ev('ac_trialBalance("' + D0 + '")');
    ok('WS2 trial balance balances (debits = credits)', tb0.balanced && tb0.totalD === tb0.totalC, 'D=' + tb0.totalD + ' C=' + tb0.totalC);
    ok('WS2 trial balance total = 33600', tb0.totalD === 33600, 'got ' + tb0.totalD);
    ok('WS2 trial balance capital plug = 29600', tb0.plug === 29600, 'got ' + tb0.plug);
    const tb1 = ev('ac_trialBalance("' + D1 + '")');
    ok('WS2 trial balance as of D1 balances', tb1.balanced, 'D=' + tb1.totalD + ' C=' + tb1.totalC);
    ok('WS2 trial balance as of D1 total = 33900 (stock reconstructed)', tb1.totalD === 33900, 'got ' + tb1.totalD);
    const bs0 = ev('ac_balanceSheet("' + D0 + '")');
    ok('WS2 balance sheet balances (A = L + E)', bs0.balanced && bs0.totalA === 33600 && bs0.totalL === 4000 && bs0.equity === 29600,
      'A=' + bs0.totalA + ' L=' + bs0.totalL + ' E=' + bs0.equity);
    ok('WS2 balance sheet net profit to date = 1000', bs0.netProfitToDate === 1000, 'got ' + bs0.netProfitToDate);
    const plAll = ev('ac_plData("' + D2 + '","' + D0 + '")');
    ok('WS2 P&L sales 4400 / COGS 2900 / gross 1500', plAll.salesTotal === 4400 && plAll.cogs === 2900 && plAll.gross === 1500,
      'sales=' + plAll.salesTotal + ' cogs=' + plAll.cogs + ' gross=' + plAll.gross);
    ok('WS2 P&L net = gross − shop exp (1500−500=1000), home NOT deducted', plAll.net === 1000 && plAll.homeExp === 300, 'net=' + plAll.net);
    const pl0 = ev('ac_plData("' + D0 + '","' + D0 + '")');
    ok('WS2 P&L today: sales 1400, gross 500, net 0', pl0.salesTotal === 1400 && pl0.gross === 500 && pl0.net === 0,
      'sales=' + pl0.salesTotal + ' gross=' + pl0.gross + ' net=' + pl0.net);

    // ---------- profit sheets ----------
    const pg = ev('ac_profitGroups("' + D2 + '","' + D0 + '")');
    const byKey = (arr, k) => arr.find(r => r.key === k);
    ok('WS2 profit by company: Demo Company 1000', byKey(pg.byCompany, 'Demo Company') && byKey(pg.byCompany, 'Demo Company').profit === 1000);
    ok('WS2 profit by company: Demo Agro 300, Demo Seeds 200',
      byKey(pg.byCompany, 'Demo Agro').profit === 300 && byKey(pg.byCompany, 'Demo Seeds').profit === 200);
    ok('WS2 profit by category: Fertilizer 1000 / Pesticide 300 / Seed 200',
      byKey(pg.byCategory, 'Fertilizer').profit === 1000 && byKey(pg.byCategory, 'Pesticide').profit === 300 && byKey(pg.byCategory, 'Seed').profit === 200);
    ok('WS2 profit by party: A 1000 / B 200 / Walk-in 300',
      byKey(pg.byParty, 'ac-cus-a').profit === 1000 && byKey(pg.byParty, 'ac-cus-b').profit === 200 && byKey(pg.byParty, 'walkin:Walk-in').profit === 300);
    ok('WS2 company profits reconcile to gross profit 1500',
      pg.byCompany.reduce((a, r) => a + r.profit, 0) === 1500);
    ok('WS2 category profits reconcile to gross profit 1500',
      pg.byCategory.reduce((a, r) => a + r.profit, 0) === 1500);
    ok('WS2 profit margin: Demo Company 33.3%',
      byKey(pg.byCompany, 'Demo Company').margin === 33.3, 'got ' + byKey(pg.byCompany, 'Demo Company').margin);

    // ---------- area ledger ----------
    ev('ac_areaSort="amount"; ac_areaFilter="all"; ac_areaType="all"; ac_areaQ=""; ac_areaZero=false;');
    const al = ev('ac_areaLedgerData()');
    ok('WS2 area ledger: 2 areas', al.groups.length === 2, 'got ' + al.groups.length);
    ok('WS2 area ledger sorted by amount: Demo Chak 1 (4000) first', al.groups[0].area === 'Demo Chak 1' && al.groups[0].total === 4000,
      'first=' + al.groups[0].area + ' ' + al.groups[0].total);
    ok('WS2 area ledger hides zero balance (A=0) by default', al.count === 2, 'got ' + al.count);
    ev('ac_areaZero=true;');
    const alZ = ev('ac_areaLedgerData()');
    ok('WS2 area ledger shows zero balances when toggled', alZ.count === 3, 'count=' + alZ.count + ' rows=' + alZ.groups.map(g => g.rows.map(r => r.name + ':' + r.balance).join(',')).join(' | '));
    ev('ac_areaZero=false; ac_areaFilter=ac_normArea("Demo Chak 2");');
    const al2 = ev('ac_areaLedgerData()');
    ok('WS2 area ledger filter by area: only Demo Chak 2 / B 1600', al2.groups.length === 1 && al2.count === 1 && al2.total === 1600);
    ev('ac_areaFilter="all"; ac_areaSort="name";');
    const al3 = ev('ac_areaLedgerData()');
    ok('WS2 area ledger sort by name works', al3.groups[0].rows[0].name === 'Demo Customer B' || al3.groups[1].rows[0].name === 'Demo Customer B');
    ev('ac_areaQ="Demo Supplier"; ac_areaSort="amount";');
    ok('WS2 area ledger search finds supplier only', ev('ac_areaLedgerData()').count === 1);
    ev('ac_areaQ="";');

    // ---------- payable / receivable ----------
    ev('ac_prTab="recv"; ac_prAccType="all"; ac_prLedgerType="all"; ac_prArea="all"; ac_prQ="";');
    const prR = ev('ac_payRecvData()');
    ok('WS2 receivable: only B 1600', prR.rows.length === 1 && prR.total === 1600, 'rows=' + prR.rows.length + ' total=' + prR.total);
    ev('ac_prAccType="credit";');
    ok('WS2 receivable filter accType=credit keeps B', ev('ac_payRecvData()').rows.length === 1);
    ev('ac_prAccType="regular";');
    ok('WS2 receivable filter accType=regular empties', ev('ac_payRecvData()').rows.length === 0);
    ev('ac_prAccType="all"; ac_prLedgerType="season";');
    ok('WS2 receivable filter ledgerType=season keeps B', ev('ac_payRecvData()').rows.length === 1);
    ev('ac_prLedgerType="all"; ac_prArea="Demo Chak 1";');
    ok('WS2 receivable filter area=Demo Chak 1 empties', ev('ac_payRecvData()').rows.length === 0);
    ev('ac_prArea="all"; ac_prTab="pay";');
    const prP = ev('ac_payRecvData()');
    ok('WS2 payable: supplier 4000', prP.rows.length === 1 && prP.total === 4000);
    ev('ac_prTab="adv";');
    ok('WS2 advances view empty at baseline', ev('ac_payRecvData()').rows.length === 0);
    ev('ac_prTab="recv";');

    // ---------- profit analysis ----------
    const pa = ev('ac_profitAnalysisData("' + D2 + '","' + D0 + '")');
    ok('WS2 profit analysis net = 1000', pa.pl.net === 1000);
    ok('WS2 profit analysis: 3 categories, 3 products', pa.byCategory.length === 3 && pa.byProduct.length === 3);
    ok('WS2 profit analysis top product = Demo Fertilizer (1000)', pa.byProduct[0].name === 'Demo Fertilizer' && pa.byProduct[0].profit === 1000);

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
    ok('WS2 cheque saved as pending', !!chq1 && chq1.status === 'pending' && chq1.direction === 'in', chq1 && chq1.status);
    const pay1 = DBget().payments.find(p => p.id === (chq1 && chq1.linkedPaymentId));
    ok('WS2 cheque creates linked payment (cheque/pending)', !!pay1 && pay1.method === 'cheque' && pay1.status === 'pending' && pay1.amount === 600);
    ok('WS2 pending cheque reduces khata at once (B 1600→1000)', balB() === 1000, 'got ' + balB());
    ok('WS2 pending cheque does NOT touch cash (still 500)', ev('cashInHand()') === 500);
    const alerts1 = ev('ac_chequeAlerts()');
    ok('WS2 due-soon alert lists the cheque', alerts1.dueSoon.some(c => c.chequeNo === 'CHQ-001') && alerts1.overdue.length === 0);
    // (b) clear it
    window.ac_clearCheque(chq1.id);
    ok('WS2 cheque cleared', DBget().cheques.find(c => c.id === chq1.id).status === 'cleared');
    ok('WS2 clearing clears the linked payment', DBget().payments.find(p => p.id === chq1.linkedPaymentId).status === 'cleared');
    ok('WS2 khata unchanged by clearing (B still 1000)', balB() === 1000);
    ok('WS2 cleared cheque lands in derived bank balance (+600)', ev('ac_bankBalanceAsOf("' + D0 + '")') === 600, 'got ' + ev('ac_bankBalanceAsOf("' + D0 + '")'));
    // (c) overdue cheque + bounce reversal
    openChq('customer', 'ac-cus-a', 'Demo Bank', 'CHQ-002', 500, D1, D1);
    const chq2 = DBget().cheques.find(c => c.chequeNo === 'CHQ-002');
    ok('WS2 overdue cheque in alerts', ev('ac_chequeAlerts()').overdue.some(c => c.chequeNo === 'CHQ-002'));
    ok('WS2 pending cheque makes A advance (−500)', balA() === -500, 'got ' + balA());
    const pay2id = chq2.linkedPaymentId;
    window.ac_bounceCheque(chq2.id);
    ok('WS2 bounced cheque status', DBget().cheques.find(c => c.id === chq2.id).status === 'bounced');
    ok('WS2 bounce deletes linked payment (reversal)', !DBget().payments.some(p => p.id === pay2id));
    ok('WS2 bounce restores khata (A back to 0)', balA() === 0, 'got ' + balA());
    ok('WS2 bounce leaves a tombstone', DBget().deleted.some(d => d.id === pay2id));
    // (d) supplier cheque + return
    openChq('supplier', 'ac-sup-1', 'Demo Bank', 'CHQ-003', 1000, D0, D5);
    const chq3 = DBget().cheques.find(c => c.chequeNo === 'CHQ-003');
    ok('WS2 supplier cheque is OUT', !!chq3 && chq3.direction === 'out');
    ok('WS2 supplier cheque reduces payable (4000→3000)', balS() === 3000, 'got ' + balS());
    window.ac_returnCheque(chq3.id);
    ok('WS2 returned cheque restores payable (→4000)', balS() === 4000 && DBget().cheques.find(c => c.id === chq3.id).status === 'returned');
    // (e) deleting the linked payment directly returns the cheque (delPayment hook)
    openChq('customer', 'ac-cus-b', 'Demo Bank', 'CHQ-004', 200, D0, D3);
    const chq4 = DBget().cheques.find(c => c.chequeNo === 'CHQ-004');
    window.delPayment(chq4.linkedPaymentId);
    await wait(100);
    ok('WS2 delPayment on linked payment returns the cheque', DBget().cheques.find(c => c.id === chq4.id).status === 'returned');
    ok('WS2 khata restored after direct payment delete (B 1000)', balB() === 1000, 'got ' + balB());
    // (f) trial balance WITH a pending cheque still balances
    openChq('customer', 'ac-cus-b', 'Demo Bank', 'CHQ-005', 400, D0, D3);
    const tbC = ev('ac_trialBalance("' + D0 + '")');
    ok('WS2 trial balance still balances with pending cheque', tbC.balanced && tbC.totalD === tbC.totalC, 'D=' + tbC.totalD + ' C=' + tbC.totalC);
    ok('WS2 trial balance shows cheques-in-hand 400', tbC.debits.some(x => x.label.indexOf('Cheques in hand') >= 0 && x.amount === 400));
    ok('WS2 trial balance total unchanged by pending cheque (33600)', tbC.totalD === 33600, 'got ' + tbC.totalD);
    window.ac_delCheque(DBget().cheques.find(c => c.chequeNo === 'CHQ-005').id);
    ok('WS2 deleting pending cheque restores khata (B 1000)', balB() === 1000, 'got ' + balB());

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
    ok('WS2 journal saved', !!j1);
    ok('WS2 journal moves BOTH balances (B −700, A +700)', balB() === bB0 - 700 && balA() === bA0 + 700, 'A=' + balA() + ' B=' + balB());
    ok('WS2 journal appears in A ledger (khataEntries)', ev('khataEntries(custById("ac-cus-a"))').some(e => (e.d || '').indexOf('Journal transfer') >= 0));
    ok('WS2 journal appears in B ledger (khataEntries)', ev('khataEntries(custById("ac-cus-b"))').some(e => (e.d || '').indexOf('Journal transfer') >= 0));
    ok('WS2 khata running balance still ends at custBalance (A)',
      ev('khataEntries(custById("ac-cus-a"))').reduce((a, e) => a + (Number(e.debit) || 0) - (Number(e.credit) || 0), 0) === balA());
    window.ac_delJournal(j1.id);
    ok('WS2 deleting journal restores both balances', balA() === bA0 && balB() === bB0, 'A=' + balA() + ' B=' + balB());
    // (b) CASH → customer: cash out, customer balance up
    const cash0 = ev('cashInHand()');
    openJrn('CASH', 'ac-cus-a', 300, 'Test cash to A');
    const j2 = DBget().journals.find(j => j.note === 'Test cash to A');
    ok('WS2 CASH journal reduces cashInHand by 300', ev('cashInHand()') === cash0 - 300, 'got ' + ev('cashInHand()'));
    ok('WS2 CASH journal raises customer balance by 300', balA() === bA0 + 300);
    window.ac_delJournal(j2.id);
    ok('WS2 deleting CASH journal restores cash + balance', ev('cashInHand()') === cash0 && balA() === bA0);
    // (c) supplier → CASH: payable down, cash up
    const s0 = balS();
    openJrn('ac-sup-1', 'CASH', 400, 'Test supplier to cash');
    const j3 = DBget().journals.find(j => j.note === 'Test supplier to cash');
    ok('WS2 supplier→CASH journal: payable −400, cash +400', balS() === s0 - 400 && ev('cashInHand()') === cash0 + 400);
    ok('WS2 journal appears in supplier ledger (supKhataEntries)', ev('supKhataEntries(supById("ac-sup-1"))').some(e => (e.d || '').indexOf('Journal transfer') >= 0));
    ok('WS2 supplier khata running balance ends at supBalance',
      ev('supKhataEntries(supById("ac-sup-1"))').reduce((a, e) => a + (Number(e.debit) || 0) - (Number(e.credit) || 0), 0) === balS());
    window.ac_delJournal(j3.id);
    ok('WS2 deleting supplier journal restores payable + cash', balS() === s0 && ev('cashInHand()') === cash0);

    // ---------- views render ----------
    window.go('accounting');
    await wait(300);
    ok('WS2 accounting hub renders with tab bar', doc.getElementById('view-body').innerHTML.indexOf('Accounting &amp; Reports') >= 0);
    const tabChecks = [
      ['cheques', 'Pending Cheques'], ['journals', 'Journal Entries'], ['cashbook', 'Cash Book'],
      ['daybook', 'Day Book'], ['trial', 'Trial Balance'], ['balancesheet', 'Balance Sheet'],
      ['pl', 'Profit &amp; Loss'], ['profitsheet', 'Profit Sheets'], ['arealedger', 'Area Ledger'],
      ['payrecv', 'Payable / Receivable'], ['profitanalysis', 'Advance Profit Analysis']
    ];
    for (const [tab, needle] of tabChecks) {
      ev('ac_tab="' + tab + '"; render();');
      await wait(60);
      ok('WS2 tab renders: ' + tab, doc.getElementById('view-body').innerHTML.indexOf(needle) >= 0);
    }
    // dashboard cheque banner
    ev('ac_tab="cheques";');
    window.go('dashboard');
    await wait(300);
    ok('WS2 dashboard shows cheque alert banner (CHQ-001 cleared, none pending — banner hidden)',
      doc.getElementById('view-body').innerHTML.indexOf('Cheques Due') < 0);
    openChq('customer', 'ac-cus-a', 'Demo Bank', 'CHQ-006', 100, D1, D1);
    window.go('dashboard');
    await wait(300);
    ok('WS2 dashboard shows cheque alert banner when overdue exists',
      doc.getElementById('view-body').innerHTML.indexOf('Cheques Due') >= 0);
    window.ac_bounceCheque(DBget().cheques.find(c => c.chequeNo === 'CHQ-006').id);

    // ---------- print paths (window.print stubbed) ----------
    ev('ac_cashDate="' + D0 + '"; ac_printCashBook();');
    ok('WS2 print cash book writes print-area', doc.getElementById('print-area').innerHTML.indexOf('CASH BOOK') >= 0);
    ev('ac_dayDate="' + D0 + '"; ac_printDayBook();');
    ok('WS2 print day book writes print-area', doc.getElementById('print-area').innerHTML.indexOf('DAY BOOK') >= 0);
    ev('ac_tbDate="' + D0 + '"; ac_printTrial();');
    ok('WS2 print trial balance writes print-area', doc.getElementById('print-area').innerHTML.indexOf('TRIAL BALANCE') >= 0);
    ev('ac_printCheques();');
    ok('WS2 print cheque register writes print-area', doc.getElementById('print-area').innerHTML.indexOf('CHEQUE REGISTER') >= 0);

    // ---------- staff cannot see accounting ----------
    ev(`Users.createUser({username:'staff1', name:'Staff One', password:'000000', role:'staff'})`);
    window.logout();
    await wait(300);
    doc.getElementById('login-user').value = 'staff1';
    doc.getElementById('login-pass').value = '000000';
    window.doLogin();
    await wait(400);
    ok('WS2 staff login ok', ev('session && session.role') === 'staff');
    ok('WS2 staff nav hides Accounting', !doc.getElementById('nav-accounting'));
    window.go('accounting');
    await wait(200);
    ok('WS2 staff go(accounting) redirects to dashboard', ev('currentView') === 'dashboard');
    window.logout();
    await wait(300);
    doc.getElementById('login-user').value = 'admin';
    doc.getElementById('login-pass').value = '1234';
    window.doLogin();
    await wait(400);
    ok('WS2 admin login restores Accounting nav', !!doc.getElementById('nav-accounting'));

    // ---------- cleanup fixtures ----------
    ev('DB.products=DB.products.filter(p=>p.id.indexOf("ac-")!==0);');
    ev('DB.customers=DB.customers.filter(c=>c.id.indexOf("ac-")!==0);');
    ev('DB.suppliers=DB.suppliers.filter(s=>s.id.indexOf("ac-")!==0);');
    ev('DB.sales=DB.sales.filter(s=>s.id.indexOf("ac-")!==0);');
    ev('DB.purchases=DB.purchases.filter(o=>o.id.indexOf("ac-")!==0);');
    ev('DB.payments=DB.payments.filter(p=>p.id.indexOf("ac-")!==0 && !(p.chequeId));');
    ev('DB.cheques=(DB.cheques||[]).filter(c=>c.id.indexOf("ac-")!==0);');
    ev('DB.journals=(DB.journals||[]).filter(j=>j.id.indexOf("ac-")!==0);');
    ok('WS2 fixtures cleaned up', !DBget().customers.some(c => c.id.indexOf('ac-') === 0));
  } catch (e) { ok('WS2 section threw: ' + (e && e.message || e), false); }

  // ================= WS3 — Users & Security =================
  try {
    // fresh DB, NO pre-login: this section creates its own admin ('admin1234')
    // and runs the full login flow itself.
    resetDB();
    ok('WS3 page loaded', !!DBget());
    ok('WS3 Users namespace loaded', ev('typeof Users === "object"') && ev('typeof usr_can === "function"'));

    // ---- fresh-install state (as saveSetup leaves it) ----
    ev(`DB.settings.setupDone = true; DB.settings.startDate = '2026-11-01';`);
    const admin = ev(`Users.createFirstAdmin('admin1234')`);
    ok('WS3 first admin created (username admin)', admin && admin.username === 'admin' && admin.role === 'admin');
    ok('WS3 createFirstAdmin is idempotent', ev(`Users.createFirstAdmin('other9999')`) && ev(`DB.users.length`) === 1);
    ok('WS3 no plaintext password stored', !JSON.stringify(DBget().users).includes('admin1234')
      && !!DBget().users[0].passwordHash && !!DBget().users[0].salt && DBget().users[0].hashVer === 1);
    ok('WS3 hash deterministic for same salt', ev(`Users.hashPassword('abc123','salt9') === Users.hashPassword('abc123','salt9')`));
    ok('WS3 different salt gives different hash', ev(`Users.hashPassword('abc123','salt9') !== Users.hashPassword('abc123','salt8')`));
    ok('WS3 verify: correct password', ev(`Users.verify('admin1234', DB.users[0]) === true`));
    ok('WS3 verify: wrong password', ev(`Users.verify('nope1234', DB.users[0]) === false`));

    // ---- user creation validation (admin session chahiye — {system:true}
    // bypass khatam; pehle session set karein, phir createUser) ----
    const adminSession = `session = {userId: DB.users[0].id, username:'admin', name:'Admin', role:'admin', permissions: Users.allPerms(), at: Date.now()}`;
    ev(adminSession);
    ok('WS3 duplicate username rejected', ev(`Users.createUser({username:'ADMIN', name:'Dup', password:'x1234', role:'staff'}).ok === false`));
    ok('WS3 short password rejected', ev(`Users.createUser({username:'u2', name:'Short', password:'ab', role:'staff'}).ok === false`));
    ok('WS3 bad username rejected', ev(`Users.createUser({username:'bad name!', name:'Bad', password:'x1234', role:'staff'}).ok === false`));
    const staff = ev(`Users.createUser({username:'staff1', name:'Staff One', password:'staff1234', role:'staff', permissions:{sell:true,pay:false,books:true,reports:false,settings:false}})`);
    ok('WS3 staff user created with given permissions', staff.ok && ev(`DB.users.find(u=>u.username==='staff1').permissions.pay === false`));
    ok('WS3 last admin cannot be deactivated', ev(`Users.updateUser(DB.users[0].id, {active:false}).ok === false`));
    ok('WS3 last admin cannot be demoted', ev(`Users.updateUser(DB.users[0].id, {role:'staff'}).ok === false`));
    ev(`session = null`);

    // ---- login flow (needs integrated login rework) ----
    const loginReworked = !!doc.getElementById('login-user') && !!doc.getElementById('login-pass');
    ok('WS3 login rework applied (username+password fields)', loginReworked,
      loginReworked ? '' : 'integration pending — apply users.INTEGRATION.md §3 first');
    if (loginReworked) {
      const tryLogin = async (u, p) => {
        doc.getElementById('login-user').value = u;
        doc.getElementById('login-pass').value = p;
        window.doLogin();
        await wait(250);
      };
      await tryLogin('staff1', 'wrongpass');
      ok('WS3 login failure: wrong password keeps session null', ev('!session'));
      await tryLogin('nosuchuser', 'whatever1');
      ok('WS3 login failure: unknown user keeps session null', ev('!session'));
      // deactivated user cannot log in (deactivate/reactivate as admin first)
      ev(adminSession);
      ok('WS3 deactivate staff succeeds (admin)', ev(`Users.setActive(DB.users.find(u=>u.username==='staff1').id, false).ok === true`));
      ev(`session = null`);
      await tryLogin('staff1', 'staff1234');
      ok('WS3 login failure: deactivated user blocked', ev('!session'));
      ev(adminSession);
      ev(`Users.setActive(DB.users.find(u=>u.username==='staff1').id, true)`);
      ev(`session = null`);

      await tryLogin('staff1', 'staff1234');
      ok('WS3 login success: staff session', ev(`session && session.role === 'staff' && session.username === 'staff1'`));
      ok('WS3 session carries permissions', ev(`session && session.permissions && session.permissions.sell === true && session.permissions.pay === false`));
      ok('WS3 permission allow: sell', ev(`Users.can('sell') === true`));
      ok('WS3 permission deny: pay', ev(`Users.can('pay') === false`));
      ok('WS3 usr_require blocks without permission', ev(`Users.require('pay') === false`));
      ok('WS3 usr_require allows with permission', ev(`Users.require('sell') === true`));
      ok('WS3 nav gate: staff cannot see settings/reports/users', ev(`Users.navVisible('settings') === false && Users.navVisible('reports') === false && Users.navVisible('users') === false`));
      ok('WS3 nav gate: staff sees books + newsale', ev(`Users.navVisible('accounts') === true && Users.navVisible('newsale') === true`));
      ok('WS3 login history: open entry recorded', ev(`DB.loginHistory.length >= 1 && DB.loginHistory[0].username === 'staff1' && !DB.loginHistory[0].logoutAt`));
      window.logout();
      await wait(250);
      ok('WS3 logout clears session', ev('!session'));
      ok('WS3 login history: logout recorded', ev(`DB.loginHistory[0].username === 'staff1' && !!DB.loginHistory[0].logoutAt`));

      await tryLogin('admin', 'admin1234');
      ok('WS3 login success: admin session', ev(`session && session.role === 'admin' && session.username === 'admin'`));
      ok('WS3 admin has all permissions', ev(`Users.can('settings') && Users.can('reports') && Users.can('pay')`));
      ok('WS3 nav gate: admin sees users + sysinfo', ev(`Users.navVisible('users') === true && Users.navVisible('sysinfo') === true`));
    } else {
      // pre-integration: set an admin session directly so lock/date/view
      // tests can still run against the module
      ev(`session = {userId: DB.users[0].id, username:'admin', name:'Admin', role:'admin', permissions: Users.allPerms(), at: Date.now()}`);
      ok('WS3 admin session set directly (pre-integration fallback)', ev(`session && session.role === 'admin'`));
    }

    // ---- record locking (admin session) ----
    ev(`DB.sales.push({id:'sale-test-lock', no:'INV-TEST-LOCK', date:'2026-11-10', ts:Date.now(), customerName:'Test Customer', items:[], total:100, paid:100, due:0, method:'cash'});
        DB.payments.push({id:'pay-test-lock', no:'RCPT-TEST-1', date:'2026-11-10', ts:Date.now(), type:'in', amount:500, method:'cash', status:'cleared', accountName:'Test Customer'});`);
    ok('WS3 record not locked initially', ev(`Users.isLocked(DB.sales.find(s=>s.id==='sale-test-lock')) === false`));
    ok('WS3 lock record succeeds', ev(`Users.lockRecord('sales','sale-test-lock','Audit ke liye') === true`));
    ok('WS3 locked record reports locked + reason', ev(`(function(){var s=DB.sales.find(x=>x.id==='sale-test-lock'); return s.locked && s.lockReason==='Audit ke liye' && !!s.lockedByName;})()`));
    ok('WS3 lock check BLOCKS edit on locked record', ev(`Users.lockCheck(DB.sales.find(s=>s.id==='sale-test-lock'), 'sale') === false`));
    ok('WS3 double lock rejected', ev(`Users.lockRecord('sales','sale-test-lock','dobara') === false`));
    ok('WS3 unlock succeeds', ev(`Users.unlockRecord('sales','sale-test-lock') === true`));
    ok('WS3 lock check ALLOWS edit after unlock', ev(`Users.lockCheck(DB.sales.find(s=>s.id==='sale-test-lock'), 'sale') === true`));
    ok('WS3 payment lock works too', ev(`Users.lockRecord('payments','pay-test-lock','Check') === true && Users.lockCheck(DB.payments.find(p=>p.id==='pay-test-lock'), 'payment') === false`));
    ev(`Users.unlockRecord('payments','pay-test-lock')`);

    // ---- date validation ----
    ev(`DB.sales.push({id:'sale-test-pre', no:'INV-TEST-PRE', date:'2026-10-15', ts:Date.now(), customerName:'Test Customer', items:[], total:50, paid:50, due:0, method:'cash'});
        DB.sales.push({id:'sale-test-future', no:'INV-TEST-FUT', date:'2099-01-01', ts:Date.now(), customerName:'Test Customer', items:[], total:60, paid:60, due:0, method:'cash'});`);
    const iss = ev(`Users.dateIssues()`);
    ok('WS3 date check: pre-start entries counted', iss.pre.length === 1 && iss.pre[0].id === 'sale-test-pre', 'pre=' + iss.pre.length);
    ok('WS3 date check: future entries counted', iss.future.length === 1 && iss.future[0].id === 'sale-test-future', 'future=' + iss.future.length);
    ok('WS3 date widget renders when issues exist', ev(`usr_dateWidget().indexOf('Date Check') >= 0`));
    ok('WS3 datecheck view lists both groups', ev(`usr_vDateCheck().indexOf('INV-TEST-PRE') >= 0 && usr_vDateCheck().indexOf('INV-TEST-FUT') >= 0`));

    // ---- views render ----
    ok('WS3 users view lists staff user', ev(`usr_vUsers().indexOf('staff1') >= 0`));
    ok('WS3 system info view renders counts', ev(`usr_vSysInfo().indexOf('System Info') >= 0 && usr_vSysInfo().indexOf('Data size') >= 0`));
    ok('WS3 login history view renders', ev(`usr_vLoginHistory().indexOf('Login History') >= 0`));

    // ---- password reset + own-password change ----
    ok('WS3 admin reset password works', ev(`Users.resetPassword(DB.users.find(u=>u.username==='staff1').id, 'newpass1').ok === true`));
    ok('WS3 reset: new password verifies, old does not',
      ev(`Users.verify('newpass1', DB.users.find(u=>u.username==='staff1')) === true`) &&
      ev(`Users.verify('staff1234', DB.users.find(u=>u.username==='staff1')) === false`));
    ev(`session = {userId: DB.users.find(u=>u.username==='staff1').id, username:'staff1', name:'Staff One', role:'staff', permissions: Users.defaultStaffPerms(), at: Date.now()}`);
    ok('WS3 own password change rejects wrong old password',
      ev(`Users.changeOwnPassword('ghalat', 'staff7777').ok === false`));
    ok('WS3 own password change works',
      ev(`Users.changeOwnPassword('newpass1', 'staff7777').ok === true`) &&
      ev(`Users.verify('staff7777', DB.users.find(u=>u.username==='staff1')) === true`));
  } catch (e) { ok('WS3 section threw: ' + (e && e.message || e), false); }

  // ================= WS5 — UX, Help & Backup =================
  try {
    resetDB();
    await loginAdmin();
    const W = expr => window.eval(expr);
    const iso = d => d.toISOString().slice(0, 10);
    const today = iso(new Date());
    const oldDate = iso(new Date(Date.now() - 40 * 86400000));
    const monthStart = today.slice(0, 8) + '01';
    ok('WS5 DB loaded', !!DBget());
    ok('WS5 clean seed: 0 sales in DB', DBget() && DBget().sales.length === 0);

    ok('WS5 ux module loaded (ux_vGuide exists)', typeof window.ux_vGuide === 'function');
    ok('WS5 ux module loaded (ux_loadDemoData exists)', typeof window.ux_loadDemoData === 'function');
    ok('WS5 ux module loaded (ux_applyTheme exists)', typeof window.ux_applyTheme === 'function');

    ok('WS5 admin login sets session', W('session && session.role') === 'admin');

    // ---- fixtures (obviously fake) ----
    window.eval(`
      DB.settings.shopName = 'Test Shop'; DB.settings.address = 'Test Address';
      DB.settings.phones = '0300-0000000'; DB.settings.dealerLicence = 'LIC-TEST-123';
      DB.products.push({id:'prd-pest',name:'Test Pesticide Alpha',sku:'T-1',category:'Pesticide',manufacturer:'',unit:'bottle',cost:500,price:800,stock:20,batches:[{id:'b1',qty:20,origQty:20,cost:500,date:'${today}',ref:'purchase Test Supplier',expiry:'2027-06-30',batchNo:'B-ALPHA',mfg:''}],alertQty:5,active:true,ts:Date.now()});
      DB.products.push({id:'prd-pest-exp',name:'Test Pesticide Expired',sku:'T-2',category:'Pesticide',manufacturer:'',unit:'bottle',cost:100,price:200,stock:5,batches:[{id:'b2',qty:5,origQty:5,cost:100,date:'2020-01-01',ref:'purchase Test Supplier',expiry:'2020-01-01',batchNo:'B-OLD',mfg:''}],alertQty:5,active:true,ts:Date.now()});
      DB.products.push({id:'prd-pest-dmg',name:'Test Pesticide Damaged',sku:'T-3',category:'Pesticide',manufacturer:'',unit:'bottle',cost:300,price:500,stock:3,batches:[{id:'b3',qty:3,origQty:3,cost:300,date:'${today}',ref:'damaged in transit',expiry:'',batchNo:'B-DMG',mfg:''}],alertQty:5,active:true,ts:Date.now()});
      DB.products.push({id:'prd-seed',name:'Test Wheat Seed',sku:'T-4',category:'Seed',manufacturer:'',unit:'kg',cost:140,price:180,stock:50,batches:[{id:'b4',qty:50,origQty:50,cost:140,date:'${today}',ref:'purchase Test Supplier',expiry:'2027-12-31',batchNo:'B-SEED',mfg:''}],alertQty:5,active:true,ts:Date.now()});
      DB.products.push({id:'prd-fert',name:'Test Urea',sku:'T-5',category:'Fertilizer',manufacturer:'',unit:'bag',cost:3800,price:4200,stock:10,batches:[{id:'b5',qty:10,origQty:10,cost:3800,date:'${today}',ref:'purchase Test Supplier',expiry:'',batchNo:'B-UREA',mfg:''}],alertQty:5,active:true,ts:Date.now()});
      DB.products.push({id:'prd-weed',name:'Test Weedicide Wheat',sku:'T-6',category:'Weedicide',manufacturer:'',unit:'bottle',cost:900,price:1200,stock:15,batches:[{id:'b6',qty:15,origQty:15,cost:900,date:'${today}',ref:'purchase Test Supplier',expiry:'2027-12-31',batchNo:'B-WEED',mfg:''}],alertQty:5,active:true,ts:Date.now()});
      DB.customers.push({id:'cus-a',name:'Test Customer A',phone:'0300-1111111',village:'Village X',accType:'regular',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:0,openingDir:'owed',ts:Date.now()});
      DB.customers.push({id:'cus-b',name:'Test Customer B',phone:'0300-2222222',village:'Village X',accType:'credit',ledgerType:'season',creditLimit:50000,markupRate:0,seasonCloses:[],opening:0,openingDir:'owed',ts:Date.now()});
      DB.customers.push({id:'cus-c',name:'Test Customer C',phone:'0300-3333333',village:'Village Y',accType:'credit',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:0,openingDir:'owed',ts:Date.now()});
      DB.suppliers.push({id:'sup-a',name:'Test Supplier A',phone:'0300-4444444',village:'Village X',address:'',opening:5000,openingDir:'owed',notes:'',ts:Date.now()});
      DB.suppliers.push({id:'sup-b',name:'Test Supplier B',phone:'0300-5555555',village:'Village Y',address:'',opening:1000,openingDir:'advance',notes:'',ts:Date.now()});
      DB.sales.push({id:'sale-1',no:'INV-TEST-0001',date:'${today}',ts:Date.now(),customerId:'cus-a',customerName:'Test Customer A',walkin:false,walkinPhone:'',items:[{pid:'prd-pest',name:'Test Pesticide Alpha',qty:2,unit:'bottle',rate:800,cost:500,amount:1600,batches:[{bid:'b1',qty:2}]},{pid:'prd-seed',name:'Test Wheat Seed',qty:5,unit:'kg',rate:180,cost:140,amount:900,batches:[{bid:'b4',qty:5}]}],subtotal:2500,discount:0,discPct:0,total:2500,paid:2500,due:0,cashPaid:2500,method:'cash',by:'admin',cashier:'Shop Owner'});
      DB.sales.push({id:'sale-2',no:'INV-TEST-0002',date:'${oldDate}',ts:Date.now(),customerId:'cus-a',customerName:'Test Customer A',walkin:false,walkinPhone:'',items:[{pid:'prd-seed',name:'Test Wheat Seed',qty:10,unit:'kg',rate:180,cost:140,amount:1800,batches:[]}],subtotal:1800,discount:0,discPct:0,total:1800,paid:1800,due:0,cashPaid:1800,method:'cash',by:'admin',cashier:'Shop Owner'});
      DB.sales.push({id:'sale-3',no:'INV-TEST-0003',date:'${today}',ts:Date.now(),customerId:null,customerName:'Walk-in',walkin:true,walkinPhone:'',items:[{pid:'prd-fert',name:'Test Urea',qty:1,unit:'bag',rate:4200,cost:3800,amount:4200,batches:[]}],subtotal:4200,discount:0,discPct:0,total:4200,paid:4200,due:0,cashPaid:4200,method:'cash',by:'admin',cashier:'Shop Owner'});
      DB.sales.push({id:'sale-4',no:'INV-TEST-0004',date:'${today}',ts:Date.now(),customerId:'cus-a',customerName:'Test Customer A',walkin:false,walkinPhone:'',items:[{pid:'prd-weed',name:'Test Weedicide Wheat',qty:2,unit:'bottle',rate:1200,cost:900,amount:2400,batches:[{bid:'b6',qty:2}]}],subtotal:2400,discount:0,discPct:0,total:2400,paid:2400,due:0,cashPaid:2400,method:'cash',by:'admin',cashier:'Shop Owner'});
    `);

    // ==== 1. Guide search + view mapping ====
    const gBackup = window.ux_guideSearchResults('backup');
    ok('WS5 guide search "backup" finds backup article', gBackup.some(a => a.id === 'backup'), 'found: ' + gBackup.map(a => a.id).join(','));
    const gSale = window.ux_guideSearchResults('sale');
    ok('WS5 guide search "sale" finds sale article', gSale.some(a => a.id === 'sale'));
    const gLic = window.ux_guideSearchResults('license');
    ok('WS5 guide search "license" finds license article', gLic.some(a => a.id === 'license'));
    ok('WS5 guide search "offline" finds license article', window.ux_guideSearchResults('offline').some(a => a.id === 'license'));
    ok('WS5 guide search "central" finds sync article', window.ux_guideSearchResults('central').some(a => a.id === 'sync'));
    ok('WS5 guide search gibberish finds nothing', window.ux_guideSearchResults('zzzqqqx').length === 0);
    ok('WS5 guide empty search returns all articles (>=8)', window.ux_guideSearchResults('').length >= 8, 'count=' + window.ux_guideSearchResults('').length);
    ok('WS5 guide search "batch" finds whatsnew article', window.ux_guideSearchResults('batch').some(a => a.id === 'whatsnew'));
    ok('WS5 guide search "reminder" finds whatsnew article', window.ux_guideSearchResults('reminder').some(a => a.id === 'whatsnew'));
    ok('WS5 guide search "merge" finds whatsnew article', window.ux_guideSearchResults('merge').some(a => a.id === 'whatsnew'));
    ok('WS5 guide search "shortcut" finds shortcuts article', window.ux_guideSearchResults('shortcut').some(a => a.id === 'shortcuts'));
    ok('WS5 guide search "F1" finds shortcuts article', window.ux_guideSearchResults('F1').some(a => a.id === 'shortcuts'));
    ok('WS5 guide search "keyboard" finds shortcuts article', window.ux_guideSearchResults('keyboard').some(a => a.id === 'shortcuts'));
    ok('WS5 guide search "sidebar" finds whatsnew article', window.ux_guideSearchResults('sidebar').some(a => a.id === 'whatsnew'));
    ok('WS5 guide search "low stock" finds whatsnew article', window.ux_guideSearchResults('low stock').some(a => a.id === 'whatsnew'));
    ok('WS5 guide search "title" finds whatsnew article', window.ux_guideSearchResults('title').some(a => a.id === 'whatsnew'));
    ok('WS5 guide search "daily" finds backup article', window.ux_guideSearchResults('daily').some(a => a.id === 'backup'));
    ok('WS5 guide search "naam" finds inventory article', window.ux_guideSearchResults('naam').some(a => a.id === 'inventory'));
    ok('WS5 guide lists whatsnew first', window.ux_guideSearchResults('')[0].id === 'whatsnew');
    ok('WS5 guide has 14 articles', window.ux_guideSearchResults('').length === 14, 'count=' + window.ux_guideSearchResults('').length);
    const wnArt = window.ux_guideSearchResults('').find(a => a.id === 'whatsnew');
    ok('WS5 whatsnew lists sidebar reorder', wnArt && wnArt.steps.join(' ').indexOf('doosre number par') >= 0);
    ok('WS5 whatsnew lists Title Case names', wnArt && wnArt.steps.join(' ').indexOf('Title Case') >= 0);
    ok('WS5 whatsnew lists Low Stock Sale OFF rule', wnArt && wnArt.steps.join(' ').indexOf('Sale OFF product ab Low Stock') >= 0);
    const scArt = window.ux_guideSearchResults('shortcut').find(a => a.id === 'shortcuts');
    ok('WS5 shortcuts entry: F-keys work anywhere', scArt && scArt.steps.join(' ').indexOf('kahin se bhi') >= 0);
    ok('WS5 shortcuts entry: 1-4 only New Sale when not typing', scArt && scArt.steps.join(' ').indexOf('sirf New Sale me') >= 0);
    ok('WS5 shortcuts entry: Ctrl+K focuses + selects search text', scArt && scArt.steps.join(' ').indexOf('select ho jata hai') >= 0);
    ok('WS5 shortcuts entry keeps F12 save-first tip', scArt && (scArt.tip || '').indexOf('pehle save ho jati hai') >= 0);
    const bkArt = window.ux_guideSearchResults('backup').find(a => a.id === 'backup');
    ok('WS5 backup entry: daily auto-backup step present', bkArt && bkArt.steps.join(' ').indexOf('Daily auto-backup ON ho') >= 0);
    ok('WS5 backup entry: PC saves to Documents, web downloads', bkArt && bkArt.steps.join(' ').indexOf('Documents/Agri Mall POS/backups') >= 0);
    const invArt = window.ux_guideSearchResults('').find(a => a.id === 'inventory');
    ok('WS5 inventory entry: Sale OFF not in Low Stock', invArt && invArt.steps.join(' ').indexOf('Sale OFF product Low Stock list me nahi aata') >= 0);
    ok('WS5 inventory entry: rename only in Inventory', invArt && invArt.steps.join(' ').indexOf('naam sirf Inventory me badlein') >= 0);
    ok('WS5 registers guide count is 7', window.eval('typeof UX_REGISTERS!=="undefined" ? UX_REGISTERS.length : -1') === 7);
    // ---- backup cleanup: old every-save autoBackup removed, daily only ----
    ok('BKUP old autoBackup hook removed', window.eval('typeof maybeAutoBackup') === 'undefined');
    ok('BKUP built app has no maybeAutoBackup reference', doc.documentElement.innerHTML.indexOf('maybeAutoBackup') < 0);
    window.go('settings'); await wait(600);
    ok('BKUP Settings has no per-entry auto-backup toggle', !doc.getElementById('s-auto'));
    ok('BKUP Settings still has daily auto-backup checkbox', !!doc.getElementById('s-dailybackup'));
    window.eval('DB.settings.dailyBackup=true; DB.settings.lastAutoBackupAt=0; DB.settings.lastAutoBackupReminderAt=0;');
    window.maybeDailyBackup();
    ok('BKUP daily backup reminder still runs', DBget().settings.lastAutoBackupReminderAt > 0);
    window.go('dashboard'); await wait(100);
    ok('WS5 help map: settings -> backup', window.ux_helpArticleFor('settings') === 'backup');
    ok('WS5 help map: accounts -> account', window.ux_helpArticleFor('accounts') === 'account');
    ok('WS5 help map: registers -> registers', window.ux_helpArticleFor('registers') === 'registers');
    ok('WS5 help map: unknown view -> start', window.ux_helpArticleFor('no-such-view') === 'start');
    window.ux_openHelp('backup');
    ok('WS5 ux_openHelp shows the backup article', window.ux_vGuide().indexOf('Backup kaise lein') >= 0);
    window.ux_guideSelect('');
    ok('WS5 guide list renders article titles', window.ux_vGuide().indexOf('User Guide') >= 0 && window.ux_vGuide().indexOf('Sale / Bill kaise banayein') >= 0);

    // ==== 2. Theme apply + persist ====
    window.ux_setTheme('blue');
    await wait(100);
    ok('WS5 theme blue applies --green', doc.documentElement.style.getPropertyValue('--green').trim() === '#1e40af', doc.documentElement.style.getPropertyValue('--green'));
    ok('WS5 theme blue persists in settings', DBget().settings.theme && DBget().settings.theme.preset === 'blue');
    ok('WS5 theme blue sets sidebar var --green-d', doc.documentElement.style.getPropertyValue('--green-d').trim() === '#1e3a8a');
    window.ux_setTheme('custom', '#123456', '#654321');
    await wait(100);
    ok('WS5 custom theme applies primary', doc.documentElement.style.getPropertyValue('--green').trim() === '#123456');
    ok('WS5 custom theme applies accent', doc.documentElement.style.getPropertyValue('--amber').trim() === '#654321');
    doc.documentElement.style.cssText = ''; // simulate fresh page load
    window.ux_applyTheme();
    ok('WS5 theme re-applies from settings after reload', doc.documentElement.style.getPropertyValue('--green').trim() === '#123456');
    window.ux_setTheme('default');
    await wait(100);
    ok('WS5 theme default restores base green', doc.documentElement.style.getPropertyValue('--green').trim() === '#0e5c3f');
    ok('WS5 theme settings html has 4 presets + custom pickers',
      window.ux_themeSettingsHtml().indexOf('Deep Green') >= 0 && window.ux_themeSettingsHtml().indexOf('ux-c-primary') >= 0);

    // ==== 4. Registers ====
    const pestStock = window.ux_registerRows('pest-stock');
    ok('WS5 pesticide stock register includes pesticide',
      pestStock.rows.some(r => r.join(' ').indexOf('Test Pesticide Alpha') >= 0));
    ok('WS5 pesticide stock register excludes seed',
      !pestStock.rows.some(r => r.join(' ').indexOf('Test Wheat Seed') >= 0));
    const seedSale = window.ux_registerRows('seed-sale', monthStart, today);
    ok('WS5 seed sale register includes in-period seed sale',
      seedSale.rows.some(r => r.join(' ').indexOf('Test Wheat Seed') >= 0 && r.join(' ').indexOf('INV-TEST-0001') >= 0));
    ok('WS5 seed sale register excludes pesticide items',
      !seedSale.rows.some(r => r.join(' ').indexOf('Test Pesticide Alpha') >= 0));
    ok('WS5 seed sale register excludes out-of-period sale',
      !seedSale.rows.some(r => r.join(' ').indexOf('INV-TEST-0002') >= 0));
    ok('WS5 seed sale register total amount is 900', seedSale.totAmt === 900, 'totAmt=' + seedSale.totAmt);
    const fertSale = window.ux_registerRows('fert-sale', monthStart, today);
    ok('WS5 fertilizer sale register finds urea sale', fertSale.rows.length === 1 && fertSale.totAmt === 4200);
    const expReg = window.ux_registerRows('expired');
    ok('WS5 expired register includes expired batch',
      expReg.rows.some(r => r.join(' ').indexOf('Test Pesticide Expired') >= 0 && r.join(' ').indexOf('Expired') >= 0));
    ok('WS5 expired register includes damaged batch',
      expReg.rows.some(r => r.join(' ').indexOf('Test Pesticide Damaged') >= 0 && r.join(' ').indexOf('Damaged') >= 0));
    ok('WS5 expired register excludes valid stock',
      !expReg.rows.some(r => r.join(' ').indexOf('Test Pesticide Alpha') >= 0));
    const lh = window.ux_letterhead('Pesticide Stock Register', 'As on test');
    ok('WS5 letterhead has shop name + licence', lh.indexOf('Test Shop') >= 0 && lh.indexOf('LIC-TEST-123') >= 0);
    const regHtml = window.ux_vRegisters();
    ['Pesticide Stock Register', 'Pesticide Sale Register', 'Seed Stock Register', 'Seed Sale Register',
     'Fertilizer Stock Register', 'Fertilizer Sale Register', 'Expired / Damaged Stock Register']
      .forEach(name => ok('WS5 registers view lists: ' + name, regHtml.indexOf(name) >= 0));
    window.print = () => {}; // jsdom has no print
    window.ux_regPrint('pest-stock');
    const pa = doc.getElementById('print-area').innerHTML;
    ok('WS5 register print has letterhead + product', pa.indexOf('LIC-TEST-123') >= 0 && pa.indexOf('Test Pesticide Alpha') >= 0);
    // v1.3.0: Weedicide category (gandum ki spray) — Pesticide register mein shaamil
    ok('WS5 categories include Weedicide', W('PRODUCT_CATEGORIES.indexOf("Weedicide") >= 0'));
    ok('WS5 product form offers Weedicide', window.catOptions('').indexOf('Weedicide') >= 0);
    ok('WS5 pesticide stock register includes weedicide',
      window.ux_registerRows('pest-stock').rows.some(r => r.join(' ').indexOf('Test Weedicide Wheat') >= 0));
    ok('WS5 pesticide sale register includes weedicide sale',
      window.ux_registerRows('pest-sale', monthStart, today).rows.some(r => r.join(' ').indexOf('Test Weedicide Wheat') >= 0 && r.join(' ').indexOf('INV-TEST-0004') >= 0));
    ok('WS5 seed sale register excludes weedicide items',
      !seedSale.rows.some(r => r.join(' ').indexOf('Test Weedicide Wheat') >= 0));

    // ==== 6. Accounts / suppliers filters ====
    ok('WS5 accounts filter: no filter shows all 3',
      window.ux_accFiltered(DBget().customers).length === 3);
    window.ux_accSetFilter('area', window.ac_normArea('Village X'));
    ok('WS5 accounts filter: area Village X narrows to 2',
      window.ux_accFiltered(DBget().customers).length === 2);
    window.ux_accSetFilter('type', 'credit');
    ok('WS5 accounts filter: area X + credit narrows to 1',
      window.ux_accFiltered(DBget().customers).length === 1 &&
      window.ux_accFiltered(DBget().customers)[0].id === 'cus-b');
    window.ux_accClearFilters();
    window.ux_accSetFilter('ledger', 'season');
    ok('WS5 accounts filter: season ledger narrows to 1',
      window.ux_accFiltered(DBget().customers).length === 1);
    window.ux_accClearFilters();
    ok('WS5 accounts filter: clear restores all 3',
      window.ux_accFiltered(DBget().customers).length === 3);
    const accRow = window.ux_accFilterRow();
    ok('WS5 accounts filter row shows area counts', accRow.indexOf('Village X (2)') >= 0 && accRow.indexOf('Village Y (1)') >= 0);
    ok('WS5 accounts filter row shows type counts', accRow.indexOf('Credit (2)') >= 0 && accRow.indexOf('Regular (1)') >= 0);
    ok('WS5 suppliers filter: area Village X narrows to 1',
      (() => { window.ux_supSetFilter('area', window.ac_normArea('Village X')); return window.ux_supFiltered(DBget().suppliers).length === 1; })());
    window.ux_supClearFilters();
    ok('WS5 suppliers filter: balance due narrows to 1',
      (() => { window.ux_supSetFilter('bal', 'due'); return window.ux_supFiltered(DBget().suppliers).length === 1; })());
    ok('WS5 suppliers filter: balance advance narrows to 1',
      (() => { window.ux_supSetFilter('bal', 'advance'); return window.ux_supFiltered(DBget().suppliers).length === 1; })());
    window.ux_supClearFilters();
    const supRow = window.ux_supFilterRow();
    ok('WS5 suppliers filter row shows counts', supRow.indexOf('Village X (1)') >= 0 && supRow.indexOf('Dena hai (1)') >= 0);

    // ==== 3. Drive backup (web path) ====
    ok('WS5 drive backup without path returns false',
      (await window.ux_driveBackup()) === false && !DBget().settings.lastDriveAt);
    ok('WS5 drive settings html has path input + button',
      window.ux_driveSettingsHtml().indexOf('s-drivepath') >= 0 && window.ux_driveSettingsHtml().indexOf('Backup to Drive') >= 0);
    window.eval(`DB.settings.driveFolderPath = '/fake/Drive/POS Backups';`);
    const realDownload = window.download;
    window.download = () => true; // stub browser download in jsdom
    ok('WS5 drive backup with path succeeds on web', (await window.ux_driveBackup()) === true);
    ok('WS5 drive backup stamps lastDriveAt', !!DBget().settings.lastDriveAt);
    ok('WS5 drive status text shows last backup', window.ux_driveStatusText().indexOf('Aakhri Drive backup') >= 0);
    window.download = realDownload;
    window.eval(`DB.settings.driveFolderPath = ''; DB.settings.lastDriveAt = null;`);

    // ==== 5. Demo dataset (last — it mutates counts) ====
    // Full 144-record realistic dataset (22 Nov 2026 rebuild): counts below
    // are the demo contract — update them together with ux_loadDemoData.
    const demoKeys = ['products', 'customers', 'suppliers', 'companies', 'warehouses', 'sales', 'purchases', 'payments', 'cheques', 'journals', 'stockTransfers', 'holds', 'tempLedger', 'parked', 'users', 'loginHistory'];
    const before = {};
    demoKeys.forEach(k => { before[k] = DBget()[k].length; });
    const demoExpect = {products:20, customers:12, suppliers:7, companies:6, warehouses:1, sales:24, purchases:12, payments:35, cheques:4, journals:4, stockTransfers:2, holds:3, tempLedger:6, parked:2, users:2, loginHistory:4};
    ok('WS5 demo load succeeds', window.ux_loadDemoData() === true);
    demoKeys.forEach(k => ok('WS5 demo load creates ' + demoExpect[k] + ' ' + k, DBget()[k].length === before[k] + demoExpect[k], 'got ' + DBget()[k].length + ' (before ' + before[k] + ')'));
    const dc = window.ux_demoCount();
    ok('WS5 demo counts total 144', dc.total === 144, JSON.stringify(dc));
    ok('WS5 demo counts match per collection', demoKeys.every(k => dc[k] === demoExpect[k]), JSON.stringify(dc));
    ok('WS5 every added record is demo-marked',
      demoKeys.every(k => DBget()[k].length - before[k] === dc[k]));
    ok('WS5 demo sale references a demo product', (() => {
      const s = DBget().sales.find(x => x && x.demo);
      return s && s.items.length && DBget().products.some(p => p.id === s.items[0].pid && p.demo);
    })());
    ok('WS5 demo cheque states cover pending/cleared/bounced', (() => {
      const st = DBget().cheques.filter(c => c && c.demo).map(c => c.status);
      return st.indexOf('pending') >= 0 && st.indexOf('cleared') >= 0 && st.indexOf('bounced') >= 0;
    })());
    ok('WS5 demo dashboard figures are non-zero', window.cashInHand() > 0 && window.totalUdhaar() > 0 && window.totalSupplierDue() > 0,
      'cash=' + window.cashInHand() + ' udhaar=' + window.totalUdhaar() + ' supDue=' + window.totalSupplierDue());
    ok('WS5 double demo load is refused', window.ux_loadDemoData() === false);
    ok('WS5 double demo load creates no duplicates', window.ux_demoCount().total === 144);
    ok('WS5 demo settings html shows counts + wipe button',
      window.ux_demoSettingsHtml().indexOf('144 records') >= 0 && window.ux_demoSettingsHtml().indexOf('ux_wipeDemoData') >= 0);
    const demoProdId = DBget().products.find(p => p && p.demo).id;
    window.confirm = () => true; // jsdom has no confirm dialog
    ok('WS5 demo wipe succeeds', window.ux_wipeDemoData() === true);
    ok('WS5 demo wipe removes all demo records', window.ux_demoCount().total === 0);
    ok('WS5 demo wipe leaves fixtures untouched',
      demoKeys.every(k => DBget()[k].length === before[k]) && DBget().products.some(p => p.id === 'prd-pest'));
    ok('WS5 demo wipe writes tombstones', DBget().deleted.some(d => d.id === demoProdId));
    ok('WS5 demo wipe with no demo data returns false', window.ux_wipeDemoData() === false);
  } catch (e) { ok('WS5 section threw: ' + (e && e.message || e), false); }

    // ---- Phase 4: license activation + billing lock ----
    try {
      resetDB();
      await loginAdmin();
      const L = window.License;
      const LIC = 'AMPOS-TEST-SHOP-ABCD-LZZB';
      const setLic = (lic) => { window.eval('DB.settings.license = ' + JSON.stringify(lic) + '; saveDB();'); };
      const now = Date.now();
      const DAY = 86400000;

      // key format + checksum
      ok('LIC keyValid accepts a good key', L.keyValid(LIC));
      ok('LIC checksumFor matches the key tail', L.checksumFor('TESTSHOPABCD') === 'LZZB');
      ok('LIC tampered checksum fails', L.keyValid('AMPOS-TEST-SHOP-ABCD-LZZC') === false);
      ok('LIC wrong prefix fails', L.keyValid('XXXX-TEST-SHOP-ABCD-LZZB') === false);
      ok('LIC short key fails', L.keyValid('AMPOS-TEST-SHOP') === false);
      ok('LIC lowercase + spaces normalize', L.normalizeKey(' ampos-test-shop-abcd-lzzb ') === LIC && L.keyValid('ampos-test-shop-abcd-lzzb'));
      ok('LIC dashes optional', L.normalizeKey('AMPOSTESTSHOPABCDLZZB') === LIC);

      // endpoint: real deployed license server (20 Nov 2026, Version 1)
      ok('LIC endpoint is the deployed server', L.endpoint() === 'https://script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec');
      ok('LIC endpointConfigured true with deployed server', L.endpointConfigured() === true);

      // machine fingerprint: stable + persisted (jsdom file:// has no
      // localStorage — opaque origin — so persistence falls back to stability)
      const m1 = L.machineId(), m2 = L.machineId();
      ok('LIC machineId stable', m1 === m2 && m1.indexOf('m-') === 0);
      let licPersisted = false;
      try { licPersisted = window.localStorage.getItem('agrimall_pos_v1_machine') === m1; }
      catch (e) { licPersisted = (m1 === m2); }
      ok('LIC machineId persisted in localStorage', licPersisted);

      // state machine — no trial anywhere
      setLic(null);
      ok('LIC no licence -> setup', L.getStatus().state === 'setup');
      ok('LIC setup is not active', L.isActive() === false && L.canBill() === false);
      ok('LIC setup lock message', L.lockMessage().indexOf('activate nahi') >= 0);
      setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'active', lastCheck: now });
      ok('LIC lifetime -> active', L.getStatus().state === 'active' && L.isActive() && L.canBill());
      ok('LIC lifetime statusText', L.statusText() === 'Lifetime licence');
      ok('LIC masked key', L.maskedKey() === 'AMPOS-****-****-****-LZZB');
      setLic({ key: LIC, type: 'year', activatedAt: now, expiresAt: now + 100 * DAY, status: 'active', lastCheck: now });
      ok('LIC year future expiry -> active', L.getStatus().state === 'active' && L.getStatus().daysLeft > 90);
      setLic({ key: LIC, type: 'year', activatedAt: now - 400 * DAY, expiresAt: now - 10 * DAY, status: 'active', lastCheck: now });
      ok('LIC year past expiry -> expired', L.getStatus().state === 'expired' && !L.isActive() && !L.canBill());
      ok('LIC expired statusText', L.statusText() === 'License expired');
      ok('LIC expired lock message mentions renew', L.lockMessage().indexOf('Renew') >= 0);
      setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'revoked', lastCheck: now });
      ok('LIC revoked -> revoked', L.getStatus().state === 'revoked' && !L.canBill());
      ok('LIC revoked statusText', L.statusText().indexOf('revoke') >= 0);
      ok('LIC no trial state in code', L.getStatus.toString().indexOf('trial') < 0 && L.isActive.toString().indexOf('trial') < 0);

      // v1.3.10: lifetime par offline grace lock NAHI (Akbar 24 Dec 2026);
      // 1-year par 7-day grace lock pehle jaisa.
      setLic({ key: LIC, type: 'lifetime', activatedAt: now - 10 * DAY, expiresAt: null, status: 'active', lastCheck: now - 3 * DAY });
      ok('LIC lifetime: 3 days offline bills', L.canBill() === true && L.graceDaysLeft() === 4);
      setLic({ key: LIC, type: 'lifetime', activatedAt: now - 10 * DAY, expiresAt: null, status: 'active', lastCheck: now - 8 * DAY });
      ok('LIC lifetime: 8 days offline bhi billing open', L.getStatus().graceLocked === false && L.canBill() === true);
      setLic({ key: LIC, type: 'lifetime', activatedAt: now - 400 * DAY, expiresAt: null, status: 'active', lastCheck: now - 365 * DAY });
      ok('LIC lifetime: 1 saal offline bhi billing open', L.canBill() === true && L.requireBilling() === true);
      setLic({ key: LIC, type: 'lifetime', activatedAt: now - 10 * DAY, expiresAt: null, status: 'active', lastCheck: now + 58 * 365 * DAY });
      ok('LIC lifetime: future lastCheck (2084) bhi billing open', L.getStatus().graceLocked === false && L.canBill() === true);
      setLic({ key: LIC, type: 'lifetime', activatedAt: now - 10 * DAY, expiresAt: null, status: 'active', lastCheck: now - 30 * DAY });
      L.updateBanner();
      ok('LIC lifetime: purana check, banner hidden', doc.getElementById('license-banner').classList.contains('hidden'));
      setLic({ key: LIC, type: 'year', activatedAt: now - 10 * DAY, expiresAt: now + 300 * DAY, status: 'active', lastCheck: now - 8 * DAY });
      ok('LIC year: 8 days offline locks billing (pehle jaisa)', L.getStatus().graceLocked === true && L.canBill() === false);
      ok('LIC year grace lock message', L.lockMessage().indexOf('7 din') >= 0);
      L.updateBanner();
      ok('LIC year: grace lock banner aata hai', !doc.getElementById('license-banner').classList.contains('hidden'));

      // billing-lock gate on saveSale (end to end)
      setLic({ key: LIC, type: 'year', activatedAt: now - 400 * DAY, expiresAt: now - 10 * DAY, status: 'active', lastCheck: now });
      const salesBefore = DBget().sales.length;
      window.eval('newDraft();');
      window.saveSale(false);
      const toastTxt = doc.getElementById('toast-root').textContent || '';
      ok('LIC expired blocks saveSale', DBget().sales.length === salesBefore && toastTxt.indexOf('License expire') >= 0);
      setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'active', lastCheck: now });
      window.eval('newDraft();');
      window.saveSale(false);
      const toastTxt2 = doc.getElementById('toast-root').textContent || '';
      ok('LIC active lets saveSale past the gate', toastTxt2.indexOf('Bill khaali hai') >= 0);
      ok('LIC requireBilling true when active', L.requireBilling() === true);

      // licence recheck checkpoints (v1.3.1): login triggers a check when stale; 6h throttle respected
      window.eval('DB.settings.license.lastCheck = Date.now() - 10*24*60*60*1000;');
      let rcLogin = 0;
      const _origRecheck = window.License.recheck;
      window.License.recheck = function(m){ rcLogin++; return Promise.resolve({ok:false, reason:'test-stub'}); };
      await loginAdmin();
      ok('LIC recheck called on login with stale lastCheck', rcLogin >= 1, 'calls=' + rcLogin);
      ok('LIC login still succeeds when recheck stubbed', window.eval('session && session.role') === 'admin');
      window.License.recheck = _origRecheck;
      let fetchCalls = 0;
      const _realFetch = window.fetch;
      window.fetch = (u, o) => { fetchCalls++; return Promise.resolve({ok: true, json: () => Promise.resolve({ok: false, error: 'x-test'})}); };
      window.eval('DB.settings.license.lastCheck = Date.now();');
      const rFresh = await window.License.recheck(false);
      ok('LIC recheck throttled when lastCheck fresh', rFresh.reason === 'not-due' && fetchCalls === 0, 'reason=' + rFresh.reason + ' fetch=' + fetchCalls);
      window.eval('DB.settings.license.lastCheck = Date.now() - 10*24*60*60*1000;');
      const rStale = await window.License.recheck(false);
      ok('LIC recheck fires when lastCheck stale', fetchCalls >= 1, 'fetch=' + fetchCalls);
      window.fetch = _realFetch;
      window.eval('DB.settings.license.lastCheck = Date.now();');

      // activation screen show/hide
      L.showActivationScreen('setup');
      ok('LIC activation screen shows', !doc.getElementById('license-screen').classList.contains('hidden'));
      ok('LIC activation screen hides app', doc.getElementById('app').classList.contains('hidden'));
      ok('LIC server-not-setup note hidden with deployed server', doc.getElementById('lic-server-note').classList.contains('hidden'));
      L.hideActivationScreen();
      doc.getElementById('app').classList.remove('hidden');
      ok('LIC activation screen hides again', doc.getElementById('license-screen').classList.contains('hidden'));

      // activate() with placeholder endpoint: clean failure, no network
      // (endpoint temporarily set back to the placeholder for this test)
      const actBad = await L.activate('BAD-KEY');
      ok('LIC activate rejects bad format', actBad.ok === false && actBad.reason.indexOf('format') >= 0);
      window.eval('LICENSE_ENDPOINT = "https://script.google.com/macros/s/PASTE_YOUR_LICENSE_SCRIPT_URL/exec";');
      const actNoServer = await L.activate(LIC);
      ok('LIC activate with placeholder endpoint fails cleanly', actNoServer.ok === false && actNoServer.reason.indexOf('server abhi set nahi hua') >= 0);
      window.eval('LICENSE_ENDPOINT = "https://script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec";');

      // recheck: placeholder -> no-endpoint; throttle + offline paths with a fake endpoint
      window.eval('LICENSE_ENDPOINT = "https://script.google.com/macros/s/PASTE_YOUR_LICENSE_SCRIPT_URL/exec";');
      const rcNoEp = await L.recheck(true);
      ok('LIC recheck with placeholder -> no-endpoint', rcNoEp.ok === false && rcNoEp.reason === 'no-endpoint');
      window.eval('LICENSE_ENDPOINT = "https://example.invalid/exec";');
      const rcThrottle = await L.recheck(false);
      ok('LIC recheck throttled within 24h', rcThrottle.ok === false && rcThrottle.reason === 'not-due');
      const rcOffline = await L.recheck(true);
      ok('LIC recheck offline -> offline (grace keeps billing)', rcOffline.ok === false && rcOffline.reason === 'offline' && L.canBill() === true);

      // recheck against a stubbed server: active, then revoked
      const realFetch = window.fetch;
      window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, status: 'active', type: 'year', expiresAt: now + 200 * DAY, daysLeft: 200 }) });
      const rcOk = await L.recheck(true);
      ok('LIC recheck success syncs expiry', rcOk.ok === true && DBget().settings.license.expiresAt === now + 200 * DAY);
      window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: false, status: 'revoked', error: 'License revoke ho gayi hai' }) });
      const rcRev = await L.recheck(true);
      ok('LIC server revoked blocks the app', rcRev.status === 'revoked' && L.getStatus().state === 'revoked' && !doc.getElementById('license-screen').classList.contains('hidden'));
      window.fetch = realFetch;
      window.eval('LICENSE_ENDPOINT = "https://script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec";');
      setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'active', lastCheck: now });
      L.hideActivationScreen();
      doc.getElementById('app').classList.remove('hidden');
      await loginAdmin();

      // settings license card (admin)
      window.go('settings');
      await wait(600);
      const licCard = doc.getElementById('lic-settings-card');
      ok('LIC settings card renders', !!licCard);
      ok('LIC settings card shows masked key + type', !!licCard && licCard.innerHTML.indexOf('AMPOS-****-****-****-LZZB') >= 0 && licCard.innerHTML.indexOf('Lifetime') >= 0);
      ok('LIC settings card has recheck button', !!licCard && licCard.innerHTML.indexOf('recheckManual') >= 0);

      // license banner: expired shows, active hides
      setLic({ key: LIC, type: 'year', activatedAt: now - 400 * DAY, expiresAt: now - 10 * DAY, status: 'active', lastCheck: now });
      L.updateBanner();
      ok('LIC banner shows when expired', !doc.getElementById('license-banner').classList.contains('hidden'));
      setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'active', lastCheck: now });
      L.updateBanner();
      ok('LIC banner hides when active', doc.getElementById('license-banner').classList.contains('hidden'));
    } catch (e) { ok('LIC section threw: ' + (e && e.message || e), false); }

    // ---- v1.3.0: central sync (license server = sync server) ----
    try {
      const L = window.License;
      const LIC = 'AMPOS-TEST-SHOP-ABCD-LZZB';
      const EP = 'https://script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec';
      const realFetch2 = window.fetch;
      let calls = [];
      const stubFetch = (handler) => {
        calls = [];
        window.fetch = (url, opts) => {
          let body = {};
          try { body = JSON.parse(opts && opts.body ? opts.body : '{}'); } catch (e) {}
          calls.push({ url: url, body: body });
          return Promise.resolve({ ok: true, json: () => Promise.resolve(handler(body, calls.length)) });
        };
      };
      const goDash = async () => { window.go('dashboard'); await wait(100); };
      const enableCentral = () => { window.eval('DB.settings.syncMode = "central"; DB.settings.sheetSync = true; DB.settings.centralSeq = 0;'); };

      // (1) seed defaults
      ok('CSYNC seedDB defaults central', window.eval('seedDB().settings.syncMode') === 'central' && window.eval('seedDB().settings.centralSeq') === 0);

      // (2) migrateDB: sheetUrl set -> custom, no sheetUrl -> central
      resetDB();
      window.eval('DB.settings.syncMode = undefined; DB.settings.centralSeq = undefined; DB.settings.sheetUrl = "https://example.com/exec"; migrateDB();');
      ok('CSYNC migrate keeps custom when sheetUrl set', DBget().settings.syncMode === 'custom' && DBget().settings.centralSeq === 0);
      window.eval('DB.settings.syncMode = undefined; DB.settings.centralSeq = undefined; DB.settings.sheetUrl = ""; migrateDB();');
      ok('CSYNC migrate defaults central without sheetUrl', DBget().settings.syncMode === 'central' && DBget().settings.centralSeq === 0);

      // (3) sheetCfg central returns the license endpoint + honors the checkbox
      resetDB();
      await loginAdmin();
      await goDash();
      enableCentral();
      const cfgOn = window.sheetCfg();
      ok('CSYNC sheetCfg central endpoint + on', cfgOn.mode === 'central' && cfgOn.url === EP && cfgOn.on === true, JSON.stringify(cfgOn));
      window.eval('DB.settings.sheetSync = false;');
      ok('CSYNC sheetCfg honors off checkbox', window.sheetCfg().on === false);
      window.eval('DB.settings.syncMode = "custom"; DB.settings.sheetUrl = "https://custom.example/exec"; DB.settings.sheetSync = true;');
      const cfgCustom = window.sheetCfg();
      ok('CSYNC sheetCfg custom keeps old behaviour', cfgCustom.mode === 'custom' && cfgCustom.url === 'https://custom.example/exec' && cfgCustom.on === true);

      // (4) central push posts syncPush + stores the returned seq
      resetDB();
      await loginAdmin();
      await goDash();
      enableCentral();
      stubFetch(() => ({ ok: true, seq: 1 }));
      const pushOk = await window.sheetPush(true);
      ok('CSYNC central push ok', pushOk === true);
      ok('CSYNC push went to license endpoint as syncPush', calls.length === 1 && calls[0].url === EP && calls[0].body.action === 'syncPush' && calls[0].body.key === LIC && (calls[0].body.machineId || '').indexOf('m-') === 0, JSON.stringify(calls[0] && calls[0].body));
      ok('CSYNC push sends baseSeq null on first push + db', calls[0].body.baseSeq === null && !!calls[0].body.db && !!calls[0].body.savedAt);
      ok('CSYNC push stores returned seq', DBget().settings.centralSeq === 1);
      stubFetch(() => ({ ok: true, seq: 2 }));
      await window.sheetPush(true);
      ok('CSYNC second push sends baseSeq 1', calls.length === 1 && calls[0].body.baseSeq === 1);
      ok('CSYNC seq advances to 2', DBget().settings.centralSeq === 2);

      // (5) stale push -> pull -> merge -> retry once
      resetDB();
      await loginAdmin();
      await goDash();
      enableCentral();
      window.eval('DB.settings.centralSeq = 5;');
      let pushCount = 0;
      stubFetch((body) => {
        if (body.action === 'syncPush') {
          pushCount++;
          if (pushCount === 1) return { ok: false, error: 'stale' };
          return { ok: true, seq: 7 };
        }
        if (body.action === 'syncPull') {
          const remote = JSON.parse(JSON.stringify(DBget()));
          remote.savedAt = Date.now() + 100000;
          remote.sales.push({ id: 'remote-sale-1', no: 'INV-REMOTE-1', ts: Date.now(), items: [], total: 100, paid: 100, bal: 0, customerId: '', customerName: '', method: 'cash', by: '', cashier: '' });
          return { ok: true, savedAt: remote.savedAt, seq: 6, db: remote };
        }
        return { ok: false, error: 'unknown' };
      });
      const staleOk = await window.sheetPush(true);
      ok('CSYNC stale push retries once and succeeds', staleOk === true && pushCount === 2, 'pushCount=' + pushCount);
      ok('CSYNC stale retry used pulled seq as baseSeq', calls.filter(c => c.body.action === 'syncPush')[1].body.baseSeq === 6);
      ok('CSYNC stale retry merged remote sale locally', DBget().sales.some(s => s.id === 'remote-sale-1'));
      ok('CSYNC centralSeq is 7 after retry', DBget().settings.centralSeq === 7);
      pushCount = 0;
      stubFetch((body) => {
        if (body.action === 'syncPush') { pushCount++; return { ok: false, error: 'stale' }; }
        return { ok: true, savedAt: 0, seq: DBget().settings.centralSeq, db: null };
      });
      const staleFail = await window.sheetPush(true);
      ok('CSYNC double stale fails after one retry', staleFail === false && pushCount === 2, 'pushCount=' + pushCount);

      // (6) pull with db null is a no-op
      resetDB();
      await loginAdmin();
      await goDash();
      enableCentral();
      const salesBeforeNull = DBget().sales.length;
      stubFetch(() => ({ ok: true, savedAt: 0, seq: 0, db: null }));
      const pullNull = await window.sheetPull(true, true);
      ok('CSYNC pull db null is a no-op', pullNull === false && DBget().sales.length === salesBeforeNull && DBget().settings.centralSeq === 0);

      // (7) expired license: server error surfaces, local untouched
      resetDB();
      await loginAdmin();
      window.go('settings');
      await wait(600);
      enableCentral();
      const salesBeforeExp = DBget().sales.length;
      stubFetch(() => ({ ok: false, status: 'expired', error: 'License expire ho gayi hai — sync band hai.' }));
      const pushExp = await window.sheetPush(true);
      const statusTxt = (doc.getElementById('sheet-status') && doc.getElementById('sheet-status').textContent) || '';
      ok('CSYNC expired push fails', pushExp === false);
      ok('CSYNC expired error in status line', statusTxt.indexOf('expire') >= 0, statusTxt);
      ok('CSYNC expired leaves local data untouched', DBget().sales.length === salesBeforeExp);
      await goDash();

      // (8) Settings UI: mode selector toggles sections, save persists
      resetDB();
      await loginAdmin();
      window.go('settings');
      await wait(600);
      ok('CSYNC settings has mode selector', !!doc.getElementById('s-syncmode'));
      ok('CSYNC central section visible by default', !doc.getElementById('sync-central-sec').classList.contains('hidden') && doc.getElementById('sync-custom-sec').classList.contains('hidden'));
      doc.getElementById('s-syncmode').value = 'custom';
      window.syncModeChanged();
      ok('CSYNC switching to custom toggles sections', doc.getElementById('sync-central-sec').classList.contains('hidden') && !doc.getElementById('sync-custom-sec').classList.contains('hidden'));
      doc.getElementById('s-syncmode').value = 'central';
      window.syncModeChanged();
      ok('CSYNC switching back toggles sections', !doc.getElementById('sync-central-sec').classList.contains('hidden') && doc.getElementById('sync-custom-sec').classList.contains('hidden'));
      doc.getElementById('s-syncmode').value = 'custom';
      window.saveSettings();
      ok('CSYNC saveSettings persists syncMode', DBget().settings.syncMode === 'custom');
      window.go('settings');
      await wait(600);
      ok('CSYNC saved mode re-renders selected', doc.getElementById('s-syncmode').value === 'custom' && !doc.getElementById('sync-custom-sec').classList.contains('hidden'));
      doc.getElementById('s-syncmode').value = 'central';
      window.saveSettings();
      ok('CSYNC saveSettings restores central', DBget().settings.syncMode === 'central');
      await goDash();

      // (8b) F12 / Sync Now: unsaved Settings edits must survive sync — save first, then pull+push
      resetDB();
      await loginAdmin();
      window.go('settings');
      await wait(600);
      stubFetch(() => ({ ok: false, error: 'test offline' }));
      doc.getElementById('s-name').value = 'F12 Test Shop';
      window.sheetSyncNow();
      await wait(1500);
      ok('F12 syncNow saves unsaved shop name first', DBget().settings.shopName === 'F12 Test Shop');
      ok('F12 syncNow render keeps new shop name in input', doc.getElementById('s-name') && doc.getElementById('s-name').value === 'F12 Test Shop');
      await goDash();

      // (8c) F12 hint visible on the Sync Now button (discoverability)
      window.go('settings');
      await wait(600);
      const syncBtn = doc.querySelector('button[onclick="sheetSyncNow()"]');
      ok('F12 sync button shows F12 hint', !!syncBtn && syncBtn.textContent.indexOf('F12') >= 0);
      await goDash();

      // (8d) F12 KEYPRESS: real F12 keydown saves unsaved Settings + runs sync
      resetDB();
      await loginAdmin();
      window.go('settings');
      await wait(600);
      stubFetch(() => ({ ok: false, error: 'test offline' }));
      let rcSync = 0;
      const _origR2 = window.License.recheck;
      window.License.recheck = function(m){ rcSync++; return Promise.resolve({ok:false, reason:'test-stub'}); };
      doc.getElementById('s-name').value = 'F12 Key Shop';
      doc.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'F12', bubbles: true, cancelable: true}));
      await wait(1500);
      ok('F12 keypress saves unsaved shop name first', DBget().settings.shopName === 'F12 Key Shop');
      ok('F12 keypress keeps new shop name in input', doc.getElementById('s-name') && doc.getElementById('s-name').value === 'F12 Key Shop');
      ok('F12 keypress runs sync (pull+push attempted)', calls.length >= 2, 'fetch calls=' + calls.length);
      ok('LIC recheck called at start of sheetSyncNow', rcSync >= 1, 'recheck calls=' + rcSync);
      window.License.recheck = _origR2;
      await goDash();

      // (9) setup pre-fill from the server copy on a second device
      resetDB();
      await loginAdmin();
      await goDash();
      enableCentral();
      window.eval('DB.settings.setupDone = false; DB.settings.shopName = ""; DB.settings.syncMode = "central"; DB.settings.sheetUrl = "";');
      stubFetch(() => {
        const remote = JSON.parse(JSON.stringify(DBget()));
        remote.savedAt = Date.now() + 100000;
        remote.settings.shopName = 'Remote Shop';
        remote.settings.address = 'Chak 999';
        remote.settings.phones = '03009998888';
        remote.settings.invoicePrefix = 'RS';
        remote.settings.syncMode = 'custom';
        remote.settings.sheetUrl = 'https://evil.example/exec';
        return { ok: true, savedAt: remote.savedAt, seq: 3, db: remote };
      });
      await window.sheetPull(true, true);
      ok('CSYNC pre-fill copies shop identity', DBget().settings.shopName === 'Remote Shop' && DBget().settings.address === 'Chak 999' && DBget().settings.phones === '03009998888' && DBget().settings.invoicePrefix === 'RS');
      ok('CSYNC pre-fill never copies sync settings', DBget().settings.syncMode === 'central' && DBget().settings.sheetUrl === '');

      // (10) scheduleSheetPush pulls before pushing in central mode
      resetDB();
      await loginAdmin();
      await goDash();
      enableCentral();
      window.eval('clearTimeout(sheetPushTimer); sheetPushTimer = null;');
      stubFetch((body) => {
        if (body.action === 'syncPull') return { ok: true, savedAt: 0, seq: 0, db: null };
        return { ok: true, seq: 1 };
      });
      window.scheduleSheetPush();
      await wait(2600);
      const order = calls.map(c => c.body.action);
      ok('CSYNC scheduled sync pulls before pushing', order.length === 2 && order[0] === 'syncPull' && order[1] === 'syncPush', order.join(','));
      window.eval('clearTimeout(sheetPushTimer); sheetPushTimer = null;');

      window.fetch = realFetch2;
      resetDB();
    } catch (e) { ok('CSYNC section threw: ' + (e && e.message || e), false); }

  // ============ AUDIT FIXES (v1.3.0 audit — C1/C2/M1-M7/M13/M14 + minors) ============
  try {
    const goDashA = async () => { window.go('dashboard'); await wait(100); };
    const AUD_LIC = 'AMPOS-TEST-SHOP-ABCD-LZZB';
    const AUD_EP = 'https://script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec';
    const expireLic = () => window.eval('DB.settings.license = {key:"' + AUD_LIC + '", type:"year", activatedAt:Date.now()-400*86400000, expiresAt:Date.now()-10*86400000, status:"active", lastCheck:Date.now()}; saveDB();');
    const setStaff = (perms) => window.eval('session = {userId: DB.users.find(u=>u.username==="admin").id, username:"staff-x", name:"Staff X", role:"staff", permissions: ' + JSON.stringify(perms || {sell:true, pay:true, books:true, reports:false, settings:false}) + ', at: Date.now()};');
    const setAdmin = () => window.eval('session = {userId: DB.users.find(u=>u.username==="admin").id, username:"admin", name:"Admin", role:"admin", permissions: Users.allPerms(), at: Date.now()};');
    // jsdom has no URL.createObjectURL — shim it so download() (wipe backup + drive backup) works headlessly
    if (typeof window.URL.createObjectURL !== 'function') {
      window.URL.createObjectURL = () => 'blob:test';
      window.URL.revokeObjectURL = () => {};
    }

    // ---- C1: two-device central sync — B (newer savedAt) must NOT lose A's records ----
    {
      resetDB(); await loginAdmin(); await goDashA();
      const realFetchA = window.fetch;
      const server = { seq: 0, db: null, savedAt: 0 };
      window.fetch = async (url, opts) => {
        const body = JSON.parse(opts.body);
        if (body.action === 'syncPush') {
          if (body.baseSeq !== null && body.baseSeq !== undefined && body.baseSeq !== server.seq) return { ok: true, status: 200, json: async () => ({ ok: false, error: 'stale' }) };
          server.db = JSON.parse(JSON.stringify(body.db)); server.savedAt = body.savedAt; server.seq += 1;
          return { ok: true, status: 200, json: async () => ({ ok: true, seq: server.seq }) };
        }
        if (body.action === 'syncPull') {
          return { ok: true, status: 200, json: async () => ({ ok: true, savedAt: server.savedAt, seq: server.seq, db: server.db ? JSON.parse(JSON.stringify(server.db)) : null }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: false, error: 'unknown' }) };
      };
      const enableCentralA = () => window.eval(`DB.settings.syncMode='central'; DB.settings.sheetSync=true; DB.settings.sheetUrl='${AUD_EP}'; DB.settings.license={key:'${AUD_LIC}',type:'lifetime',activatedAt:Date.now(),expiresAt:null,status:'active',lastCheck:Date.now()}; DB.settings.centralSeq=0; saveDB();`);
      try {
        enableCentralA();
        // Device A: ek sale, push (server savedAt purana — B ka boot naya hoga)
        window.eval(`DB.sales.push({id:'sale-A', no:'INV-A-1', date:todayStr(), ts:Date.now(), customerId:'', customerName:'Walk-in', walkin:true, items:[], subtotal:5000, discount:0, total:5000, paid:5000, due:0, cashPaid:5000, method:'cash', by:'admin'}); DB.savedAt = Date.now() - 3600000;`);
        const pushA = await window.sheetPush(true);
        ok('AUDIT C1 device A push ok, server seq 1', pushA === true && server.seq === 1 && server.db.sales.some(s => s.id === 'sale-A'));
        // Device B: fresh boot — savedAt NOW (server se naya), centralSeq 0
        resetDB(); await loginAdmin(); await goDashA(); enableCentralA();
        window.eval(`DB.sales.push({id:'sale-B', no:'INV-B-1', date:todayStr(), ts:Date.now(), customerId:'', customerName:'Walk-in', walkin:true, items:[], subtotal:3000, discount:0, total:3000, paid:3000, due:0, cashPaid:3000, method:'cash', by:'admin'}); DB.savedAt = Date.now(); saveDB();`);
        ok('AUDIT C1 setup: B savedAt newer than server', DBget().savedAt > server.savedAt);
        const pulled = await window.sheetPull(true, true);
        ok('AUDIT C1 B pull merges A sale despite newer local savedAt', pulled === true && DBget().sales.some(s => s.id === 'sale-A') && DBget().sales.some(s => s.id === 'sale-B'), 'pulled=' + pulled);
        ok('AUDIT C1 B centralSeq advances after merge', DBget().settings.centralSeq === 1);
        const pushB = await window.sheetPush(true);
        ok('AUDIT C1 B push ok (CAS passes after merge)', pushB === true, 'pushB=' + pushB);
        ok('AUDIT C1 server keeps BOTH devices sales after B push', server.db.sales.some(s => s.id === 'sale-A') && server.db.sales.some(s => s.id === 'sale-B'), 'server sales=' + server.db.sales.map(s => s.id).join(','));
      } finally {
        window.fetch = realFetchA;
        resetDB();
      }
    }

    // ---- C2: cheque edit updates the linked payment too (+ M4 ac_clearCheque gate) ----
    {
      resetDB(); await loginAdmin(); await goDashA();
      window.eval(`
        DB.customers.push({id:'cus-c2', name:'C2 Customer', phone:'', village:'', accType:'regular', ledgerType:'regular', creditLimit:0, opening:0, openingDir:'owed', ts:Date.now()});
        DB.suppliers.push({id:'sup-c2', name:'C2 Supplier', phone:'', village:'', opening:0, openingDir:'owed', ts:Date.now()});
      `);
      const fillCheque = (type, partyId) => {
        const typeSel = doc.getElementById('ac-cq-type');
        typeSel.value = type;
        typeSel.dispatchEvent(new window.Event('change', { bubbles: true }));
        doc.getElementById('ac-cq-party').value = partyId;
        doc.getElementById('ac-cq-bank').value = 'C2 Bank';
        doc.getElementById('ac-cq-no').value = 'CHQ-C2-1';
        doc.getElementById('ac-cq-amt').value = '5000';
        doc.getElementById('ac-cq-issue').value = window.todayStr();
        doc.getElementById('ac-cq-due').value = window.todayStr();
      };
      window.ac_openCheque();
      await wait(100);
      fillCheque('customer', 'cus-c2');
      window.ac_saveCheque();
      await wait(200);
      const chq = DBget().cheques.find(c => c.chequeNo === 'CHQ-C2-1');
      ok('AUDIT C2 customer cheque created with linked payment', !!chq && !!chq.linkedPaymentId);
      let linked = DBget().payments.find(p => p.id === (chq && chq.linkedPaymentId));
      ok('AUDIT C2 linked payment starts in/customer', !!linked && linked.type === 'in' && linked.kind === 'customer', linked && linked.type + '/' + linked.kind);
      // edit: customer -> supplier
      window.ac_openCheque(chq.id);
      await wait(100);
      fillCheque('supplier', 'sup-c2');
      window.ac_saveCheque();
      await wait(200);
      const chq2 = DBget().cheques.find(c => c.id === chq.id);
      linked = DBget().payments.find(p => p.id === chq.linkedPaymentId);
      ok('AUDIT C2 edited cheque keeps same linked payment', !!linked && chq2.linkedPaymentId === chq.linkedPaymentId);
      ok('AUDIT C2 linked payment flips to out/supplier on edit', !!linked && linked.type === 'out' && linked.kind === 'supplier' && linked.purpose === 'Cheque issued (pending clear)', linked && linked.type + '/' + linked.kind + '/' + linked.purpose);
      // M4: expired license blocks ac_clearCheque
      expireLic();
      window.ac_clearCheque(chq.id);
      await wait(100);
      ok('AUDIT M4 expired license blocks ac_clearCheque', DBget().cheques.find(c => c.id === chq.id).status === 'pending');
    }

    // ---- M1: cash return refunds exactly once; khata return reduces due; deleted product stays consistent ----
    {
      resetDB(); await loginAdmin(); await goDashA();
      window.eval(`
        DB.products.push({id:'prd-ret', name:'Ret Product', sku:'RET-1', category:'Seed', manufacturer:'', unit:'bag', cost:100, price:500, stock:10, batches:[{id:'bt-ret', qty:10, cost:100, date:todayStr(), ref:'opening', expiry:'', warehouseId:'wh-shop'}], alertQty:1, active:true, ts:Date.now()});
        DB.customers.push({id:'cus-ret', name:'Ret Customer', phone:'', village:'', accType:'regular', ledgerType:'regular', creditLimit:0, opening:0, openingDir:'owed', ts:Date.now()});
        DB.sales.push({id:'sale-ret-cash', no:'INV-RET-1', date:todayStr(), ts:Date.now(), customerId:'cus-ret', customerName:'Ret Customer', walkin:false, items:[{pid:'prd-ret', name:'Ret Product', qty:2, unit:'bag', rate:500, cost:100, amount:1000, batches:[]}], subtotal:1000, discount:0, total:1000, paid:1000, due:0, cashPaid:1000, method:'cash', by:'admin'});
      `);
      const cashBefore = window.cashInHand();
      const balBefore = window.custBalance(DBget().customers.find(c => c.id === 'cus-ret'));
      const paysBefore = DBget().payments.length;
      window.returnSale('sale-ret-cash');
      await wait(200);
      doc.getElementById('ret-qty-0').value = '1';
      window.doReturn('sale-ret-cash');
      await wait(200);
      ok('AUDIT M1 cash return reduces Cash in Hand exactly once', window.cashInHand() === cashBefore - 500, 'before=' + cashBefore + ' after=' + window.cashInHand());
      ok('AUDIT M1 cash return creates no duplicate out-payment', DBget().payments.length === paysBefore);
      ok('AUDIT M1 cash return does not raise customer balance', window.custBalance(DBget().customers.find(c => c.id === 'cus-ret')) === balBefore);
      // khata return
      window.eval(`
        DB.sales.push({id:'sale-ret-khata', no:'INV-RET-2', date:todayStr(), ts:Date.now(), customerId:'cus-ret', customerName:'Ret Customer', walkin:false, items:[{pid:'prd-ret', name:'Ret Product', qty:2, unit:'bag', rate:500, cost:100, amount:1000, batches:[]}], subtotal:1000, discount:0, total:1000, paid:0, due:1000, cashPaid:0, method:'credit', by:'admin'});
      `);
      const balKhataBefore = window.custBalance(DBget().customers.find(c => c.id === 'cus-ret'));
      window.returnSale('sale-ret-khata');
      await wait(200);
      doc.getElementById('ret-qty-0').value = '1';
      window.doReturn('sale-ret-khata');
      await wait(200);
      ok('AUDIT M1 khata return reduces customer due by retAmt', window.custBalance(DBget().customers.find(c => c.id === 'cus-ret')) === balKhataBefore - 500, 'before=' + balKhataBefore);
      // deleted-product return: qty/total consistent (no refund computed)
      window.eval(`
        DB.products = DB.products.filter(p => p.id !== 'prd-ret');
        DB.sales.push({id:'sale-ret-gone', no:'INV-RET-3', date:todayStr(), ts:Date.now(), customerId:'', customerName:'Walk-in', walkin:true, items:[{pid:'prd-ret', name:'Ret Product', qty:2, unit:'bag', rate:500, cost:100, amount:1000, batches:[]}], subtotal:1000, discount:0, total:1000, paid:1000, due:0, cashPaid:1000, method:'cash', by:'admin'});
      `);
      window.returnSale('sale-ret-gone');
      await wait(200);
      doc.getElementById('ret-qty-0').value = '1';
      window.doReturn('sale-ret-gone');
      await wait(200);
      const goneSale = DBget().sales.find(s => s.id === 'sale-ret-gone');
      ok('AUDIT M1 deleted-product return leaves total + qty unchanged', goneSale.total === 1000 && goneSale.items[0].qty === 2, 'total=' + goneSale.total + ' qty=' + goneSale.items[0].qty);
    }

    // ---- M2: supplier Payment Return increases payable; khata shows it on debit side ----
    {
      resetDB(); await loginAdmin();
      window.eval(`
        DB.suppliers.push({id:'sup-m2', name:'M2 Supplier', phone:'', village:'', opening:0, openingDir:'owed', ts:Date.now()});
        DB.purchases.push({id:'pur-m2', supplier:'M2 Supplier', total:10000, advance:0, balance:10000, date:todayStr(), ts:Date.now(), items:[], status:'received'});
        DB.payments.push({id:'pay-m2-out', kind:'supplier', accountId:'sup-m2', accountName:'M2 Supplier', type:'out', amount:3000, date:todayStr(), ts:Date.now(), method:'cash', status:'cleared', no:'M2-1'});
        DB.payments.push({id:'pay-m2-in', kind:'supplier', accountId:'sup-m2', accountName:'M2 Supplier', type:'in', amount:2000, date:todayStr(), ts:Date.now(), method:'cash', status:'cleared', no:'M2-2'});
      `);
      const supM2 = DBget().suppliers.find(s => s.id === 'sup-m2');
      ok('AUDIT M2 supplier balance: purchase - pay + return', window.supBalance(supM2) === 10000 - 3000 + 2000, 'got ' + window.supBalance(supM2));
      const keM2 = window.supKhataEntries(supM2);
      const retEntry = keM2.find(e => e.id === 'pay-m2-in');
      ok('AUDIT M2 Payment Return on debit side of supplier khata', !!retEntry && retEntry.debit === 2000 && retEntry.credit === 0);
      ok('AUDIT M2 supplier khata running balance ends at supBalance', keM2.reduce((a, e) => a + (Number(e.debit) || 0) - (Number(e.credit) || 0), 0) === window.supBalance(supM2));
      ok('AUDIT M2 ac_supBalanceAsOf matches supBalance', window.ac_supBalanceAsOf(supM2, window.todayStr()) === window.supBalance(supM2));
    }

    // ---- M3: CSV product import is admin-only ----
    {
      resetDB(); await loginAdmin(); await goDashA();
      setStaff();
      window.eval(`importRows = [{name:'Staff Import Product', sku:'SIP-1', category:'Seed', unit:'bag', cost:1, price:2, stock:1}];`);
      const prodsBefore = DBget().products.length;
      window.doImportProducts();
      await wait(100);
      ok('AUDIT M3 staff doImportProducts refused', DBget().products.length === prodsBefore && window.eval('importRows.length') === 1);
      const invHtml = window.vInventory();
      ok('AUDIT M3 Upload CSV button hidden from staff', invHtml.indexOf('openProductImport') < 0);
      ok('AUDIT M3 Download Inventory hidden from staff (cost prices — admin-only)', invHtml.indexOf('downloadInventoryCSV') < 0);
      setAdmin();
      ok('AUDIT M3 Upload CSV button visible to admin', window.vInventory().indexOf('openProductImport') >= 0);
      window.eval(`importRows = [];`);
    }

    // ---- M4: expired license blocks doReturn + delSale ----
    {
      resetDB(); await loginAdmin(); await goDashA();
      window.eval(`
        DB.products.push({id:'prd-m4', name:'M4 Product', sku:'M4-1', category:'Seed', manufacturer:'', unit:'bag', cost:100, price:500, stock:10, batches:[], alertQty:1, active:true, ts:Date.now()});
        DB.sales.push({id:'sale-m4', no:'INV-M4-1', date:todayStr(), ts:Date.now(), customerId:'', customerName:'Walk-in', walkin:true, items:[{pid:'prd-m4', name:'M4 Product', qty:1, unit:'bag', rate:500, cost:100, amount:500, batches:[]}], subtotal:500, discount:0, total:500, paid:500, due:0, cashPaid:500, method:'cash', by:'admin'});
      `);
      expireLic();
      const salesBefore = DBget().sales.length;
      window.delSale('sale-m4');
      await wait(100);
      ok('AUDIT M4 expired license blocks delSale', DBget().sales.length === salesBefore && DBget().sales.some(s => s.id === 'sale-m4'));
      window.doReturn('sale-m4');
      await wait(100);
      const s4 = DBget().sales.find(s => s.id === 'sale-m4');
      ok('AUDIT M4 expired license blocks doReturn', s4.total === 500 && s4.items[0].qty === 1);
    }

    // ---- M5: purchase receive/adjust/return are admin-only ----
    {
      resetDB(); await loginAdmin(); await goDashA();
      window.eval(`
        DB.suppliers.push({id:'sup-m5', name:'M5 Supplier', phone:'', village:'', opening:0, openingDir:'owed', ts:Date.now()});
        DB.purchases.push({id:'pur-m5', supplier:'M5 Supplier', date:todayStr(), ts:Date.now(), items:[{name:'M5 Item', qty:10, unit:'bag', cost:100, amount:1000, recQty:0}], goodsTotal:1000, freight:0, labour:0, otherCost:0, landed:0, total:1000, advance:0, balance:1000, status:'ordered'});
      `);
      setStaff();
      window.doReceive('pur-m5');
      await wait(100);
      const purM5 = DBget().purchases.find(o => o.id === 'pur-m5');
      ok('AUDIT M5 staff cannot receive a purchase', purM5.status === 'ordered' && Number(purM5.items[0].recQty) === 0);
      const purHtml = window.vPurchases();
      ok('AUDIT M5 Receive/Adjust/Return buttons hidden from staff', purHtml.indexOf('receivePurchase') < 0 && purHtml.indexOf('adjustReceived') < 0 && purHtml.indexOf('returnPurchase') < 0);
      setAdmin();
      const purHtmlA = window.vPurchases();
      ok('AUDIT M5 Receive button visible to admin', purHtmlA.indexOf('receivePurchase') >= 0);
    }

    // ---- M6 (button): Bulk Edit needs books permission ----
    {
      resetDB(); await loginAdmin(); await goDashA();
      window.eval(`
        DB.customers.push({id:'cus-m6', name:'M6 Customer', phone:'', village:'', accType:'regular', ledgerType:'regular', creditLimit:0, opening:0, openingDir:'owed', ts:Date.now()});
        ctr_bulkSel = {'cus-m6': true};
      `);
      setStaff({sell:true, pay:true, books:false, reports:false, settings:false});
      const accHtml = window.vAccounts();
      ok('AUDIT M6 Bulk Edit button hidden from staff without books', accHtml.indexOf('ctr_bulkEditModal') < 0);
      ok('AUDIT M6 Clear selection still available to staff', accHtml.indexOf('ctr_bulkClear') >= 0);
      setAdmin();
      ok('AUDIT M6 Bulk Edit button visible to admin', window.vAccounts().indexOf('ctr_bulkEditModal') >= 0);
      window.eval(`ctr_bulkSel = {};`);
    }

    // ---- M13: P&L has no double-counted Discount row ----
    {
      resetDB(); await loginAdmin();
      const D0 = window.todayStr();
      window.eval(`
        DB.sales.push({id:'sale-m13', no:'INV-M13-1', date:'${D0}', ts:Date.now(), customerId:'', customerName:'Walk-in', walkin:true, items:[{pid:'', name:'M13 Item', qty:2, unit:'bag', rate:1000, cost:600, amount:2000, batches:[]}], subtotal:2000, discount:200, total:1800, paid:1800, due:0, cashPaid:1800, method:'cash', by:'admin'});
        ac_plFrom = '${D0}'; ac_plTo = '${D0}';
      `);
      const pl = window.ac_plData(D0, D0);
      ok('AUDIT M13 P&L arithmetic: Sales - COGS = Gross (no double discount)', pl.salesTotal - pl.cogs === pl.gross, 'sales=' + pl.salesTotal + ' cogs=' + pl.cogs + ' gross=' + pl.gross);
      ok('AUDIT M13 P&L table has no Discount row', window.ac_vPL().indexOf('Discounts given') < 0);
    }

    // ---- M14: area ledger splits receivable / payable ----
    {
      resetDB(); await loginAdmin();
      window.eval(`
        DB.customers.push({id:'cus-m14', name:'M14 Customer', phone:'', village:'M14 Chak', accType:'regular', ledgerType:'regular', creditLimit:0, opening:1600, openingDir:'owed', ts:Date.now()});
        DB.suppliers.push({id:'sup-m14', name:'M14 Supplier', phone:'', village:'M14 Chak', opening:4000, openingDir:'owed', ts:Date.now()});
        ac_areaSort='amount'; ac_areaFilter='all'; ac_areaType='all'; ac_areaQ=''; ac_areaZero=false;
      `);
      const al14 = window.ac_areaLedgerData();
      const g14 = al14.groups.find(g => g.area === 'M14 Chak');
      ok('AUDIT M14 area ledger splits receivable/payable', !!g14 && g14.recv === 1600 && g14.pay === 4000, g14 && JSON.stringify({recv:g14.recv, pay:g14.pay, net:g14.net}));
      ok('AUDIT M14 area ledger net = recv - pay', !!g14 && g14.net === 1600 - 4000);
      ok('AUDIT M14 area ledger view shows split totals', window.ac_vAreaLedger().indexOf('Receivable:') >= 0 && window.ac_vAreaLedger().indexOf('Area total:') < 0);
    }

    // ---- Minors: tombstones / settings merge / sheetCfg / dashboard / advMethod / wipe / logs / guide / demo ----
    {
      resetDB(); await loginAdmin();
      // stockTransfers tombstone (applyTombstones + mergeSheetDB)
      window.eval(`
        DB.stockTransfers.push({id:'st-audit', fromWarehouseId:'wh-shop', toWarehouseId:'wh-godown', items:[], date:todayStr(), ts:1000, by:'admin'});
        recordDelete('st-audit');
        applyTombstones();
      `);
      ok('AUDIT tombstone removes deleted stockTransfer', !DBget().stockTransfers.some(t => t.id === 'st-audit'));
      window.eval(`
        DB.stockTransfers.push({id:'st-audit2', fromWarehouseId:'wh-shop', toWarehouseId:'wh-godown', items:[], date:todayStr(), ts:1000, by:'admin'});
        const remote = JSON.parse(JSON.stringify(DB));
        remote.deleted.push({id:'st-audit2', ts:2000});
        mergeSheetDB(remote, Date.now());
      `);
      ok('AUDIT mergeSheetDB tombstone removes deleted stockTransfer', !DBget().stockTransfers.some(t => t.id === 'st-audit2'));

      // ---- v1.3.3 clock-jump hardening (PC date 2084 par jump: prune ne
      // saare 231 tombstones saaf kar diye thay, savedAt future me atak gaya) ----
      resetDB(); await loginAdmin();
      const _now13 = Date.now();
      const _jump13 = _now13 + 58 * 365 * 86400000; // ~2084
      window.eval(`
        DB.sales.push({id:'sale-clock13', no:'INV-CLOCK-1', date:todayStr(), ts:${_now13}, customerId:'', customerName:'Walk-in', walkin:true, items:[], subtotal:100, discount:0, total:100, paid:100, due:0, cashPaid:100, method:'cash', by:'admin'});
        DB.deleted = [{id:'tomb-recent13', ts:${_now13 - 10 * 86400000}}, {id:'tomb-mid13', ts:${_now13 - 80 * 86400000}}];
        DB.settings.lastSheetAt = ${_now13};
      `);
      window.eval(`window.__realNow13 = Date.now; Date.now = function(){ return ${_jump13}; }; applyTombstones(); Date.now = window.__realNow13; delete window.__realNow13;`);
      ok('v1.3.3 prune with clock jumped +58y keeps all tombstones',
        DBget().deleted.some(d => d.id === 'tomb-recent13') && DBget().deleted.some(d => d.id === 'tomb-mid13'),
        'deleted=' + JSON.stringify(DBget().deleted.map(d => d.id)));
      window.eval(`
        const remote13 = JSON.parse(JSON.stringify(DB));
        window.__realNow13 = Date.now; Date.now = function(){ return ${_jump13}; };
        mergeSheetDB(remote13, ${_now13});
        Date.now = window.__realNow13; delete window.__realNow13;
      `);
      ok('v1.3.3 mergeSheetDB prune with jumped clock keeps tombstones',
        DBget().deleted.some(d => d.id === 'tomb-recent13') && DBget().deleted.some(d => d.id === 'tomb-mid13'),
        'deleted=' + JSON.stringify(DBget().deleted.map(d => d.id)));
      window.eval(`DB.deleted.push({id:'tomb-old13', ts:Date.now() - 100 * 86400000}); applyTombstones();`);
      ok('v1.3.3 prune with correct clock still removes >90d tombstones',
        !DBget().deleted.some(d => d.id === 'tomb-old13') && DBget().deleted.some(d => d.id === 'tomb-recent13') && DBget().deleted.some(d => d.id === 'tomb-mid13'),
        'deleted=' + JSON.stringify(DBget().deleted.map(d => d.id)));
      window.eval(`DB.savedAt = ${_jump13}; clampSavedAt();`);
      ok('v1.3.3 savedAt clamp resets 2084 savedAt to now',
        DBget().savedAt <= Date.now() + 1000 && DBget().savedAt >= _now13 - 1000, 'savedAt=' + DBget().savedAt);
      ok('v1.3.3 savedAt clamp is logged', DBget().logs.some(l => l.action === 'savedAt clock clamp'));
      const _sane13 = Date.now() - 3600000;
      window.eval(`DB.savedAt = ${_sane13}; clampSavedAt();`);
      ok('v1.3.3 savedAt clamp leaves sane savedAt untouched', DBget().savedAt === _sane13, 'savedAt=' + DBget().savedAt);

      // ---- v1.3.3 purchase pid backfill V2 (28 live items bina pid thay) ----
      resetDB(); await loginAdmin();
      window.eval(`
        DB.products.push({id:'prd-gropper13', name:'Gropper 20% WG', unit:'packet', cost:115, price:220, stock:5, batches:[], alertQty:1, active:true, ts:Date.now()});
        DB.products.push({id:'prd-khal13', name:'Khal Binola', unit:'kg', cost:93, price:120, stock:50, batches:[], alertQty:5, active:true, ts:Date.now()});
        DB.products.push({id:'prd-dup13a', name:'Dup Item', unit:'pcs', cost:10, price:20, stock:1, batches:[], alertQty:1, active:true, ts:Date.now()});
        DB.products.push({id:'prd-dup13b', name:'dup item', unit:'pcs', cost:10, price:20, stock:1, batches:[], alertQty:1, active:true, ts:Date.now()});
        DB.purchases.push({id:'pur-pid13', supplier:'Test Sup', date:todayStr(), ts:Date.now(), status:'received', total:400, items:[
          {name:'GROPPER 20% WG', qty:1, rate:115, amount:115, recQty:1},
          {name:'KHAL BINOLA', qty:1, rate:93, amount:93, recQty:1},
          {name:'Dup Item', qty:1, rate:10, amount:10, recQty:1},
          {name:'No Such Product XYZ', qty:1, rate:10, amount:10, recQty:1}
        ]});
        DB.settings.purchasePidBackfilled = true; DB.settings.titleCaseNamesDone = true;
        DB.settings.purchasePidBackfilledV2 = undefined;
        migrateDB();
      `);
      const _pur13 = DBget().purchases.find(o => o.id === 'pur-pid13');
      ok('v1.3.3 pid V2 links missing-pid item by normalized name + refreshes snapshot',
        _pur13.items[0].pid === 'prd-gropper13' && _pur13.items[0].name === 'Gropper 20% WG' &&
        _pur13.items[1].pid === 'prd-khal13' && _pur13.items[1].name === 'Khal Binola',
        JSON.stringify(_pur13.items.map(it => [it.name, it.pid || null])));
      ok('v1.3.3 pid V2 leaves ambiguous/no match unlinked',
        !_pur13.items[2].pid && !_pur13.items[3].pid,
        JSON.stringify(_pur13.items.map(it => [it.name, it.pid || null])));
      window.eval(`DB.purchases.find(o => o.id === 'pur-pid13').items.push({name:'GROPPER 20% WG', qty:1, rate:115, amount:115, recQty:1}); migrateDB();`);
      const _pur13b = DBget().purchases.find(o => o.id === 'pur-pid13');
      ok('v1.3.5 pid backfill ungated (flag set ho tab bhi late item link ho jata hai)',
        DBget().settings.purchasePidBackfilledV2 === true && _pur13b.items[4].pid === 'prd-gropper13',
        JSON.stringify(_pur13b.items.map(it => [it.name, it.pid || null])));

      // ---- v1.3.4 entry ordering (ledger date aage-peeche: ts-sort se
      // backdated/batch-typed entries tareekh se bahar dikhti thin) ----
      resetDB(); await loginAdmin();
      const _t14 = Date.now();
      window.eval(`
        DB.customers.push({id:'cus-ord14', name:'Order Test', phone:'', village:'', opening:1000, openingDir:'owed'});
        DB.sales.push({id:'sale-ord14-a', no:'INV-ORD-A', date:'2026-11-10', ts:${_t14}, customerId:'cus-ord14', customerName:'Order Test', items:[], subtotal:5000, discount:0, total:5000, paid:0, due:5000, cashPaid:0, method:'credit', by:'admin'});
        DB.payments.push({id:'pay-ord14-a', no:'RCPT-ORD-A', date:'2026-11-12', ts:${_t14 - 12*86400000}, type:'in', amount:2000, method:'cash', status:'cleared', accountId:'cus-ord14', accountName:'Order Test'});
        DB.payments.push({id:'pay-ord14-b', no:'RCPT-ORD-B', date:'2026-11-15', ts:${_t14 - 9*86400000}, type:'in', amount:500, method:'cash', status:'cleared', accountId:'cus-ord14', accountName:'Order Test'});
        DB.sales.push({id:'sale-ord14-b', no:'INV-ORD-B', date:'2026-11-15', ts:${_t14 - 8*86400000}, customerId:'cus-ord14', customerName:'Order Test', items:[], subtotal:1000, discount:0, total:1000, paid:0, due:1000, cashPaid:0, method:'credit', by:'admin'});
      `);
      const ke14 = window.khataEntries(DBget().customers.find(c => c.id === 'cus-ord14'));
      ok('v1.3.4 customer ledger opening balance first', ke14[0].d === 'Opening balance');
      ok('v1.3.4 customer ledger in date order (backdated sale before later payment)',
        ke14.map(e => e.date).join(',') === ',2026-11-10,2026-11-12,2026-11-15,2026-11-15',
        ke14.map(e => e.date + ':' + e.d).join(' | '));
      ok('v1.3.4 customer ledger same-date entries keep ts order',
        ke14[3].id === 'pay-ord14-b' && ke14[4].id === 'sale-ord14-b');
      let run14 = 0; const runs14 = ke14.map(e => (run14 += (Number(e.debit) || 0) - (Number(e.credit) || 0)));
      ok('v1.3.4 customer ledger running balance follows date order',
        JSON.stringify(runs14) === JSON.stringify([1000, 6000, 4000, 3500, 4500]), JSON.stringify(runs14));
      ok('v1.3.4 customer ledger final balance = custBalance',
        runs14[runs14.length - 1] === window.custBalance(DBget().customers.find(c => c.id === 'cus-ord14')));

      window.eval(`
        DB.suppliers.push({id:'sup-ord14', name:'Order Sup', phone:'', opening:0});
        DB.purchases.push({id:'pur-ord14-a', supplier:'Order Sup', date:'2026-11-05', ts:${_t14}, items:[], total:8000, advance:0, status:'received'});
        DB.payments.push({id:'pay-ord14-c', no:'RCPT-ORD-C', date:'2026-11-07', ts:${_t14 - 17*86400000}, type:'out', amount:3000, method:'cash', status:'cleared', accountId:'sup-ord14', accountName:'Order Sup'});
      `);
      const se14 = window.supKhataEntries(DBget().suppliers.find(x => x.id === 'sup-ord14'));
      ok('v1.3.4 supplier ledger opening first + date order',
        se14[0].d === 'Opening balance' && se14.map(e => e.date).join(',') === ',2026-11-05,2026-11-07',
        se14.map(e => e.date + ':' + e.d).join(' | '));
      let srun14 = 0; se14.forEach(e => { srun14 += (Number(e.debit) || 0) - (Number(e.credit) || 0); });
      ok('v1.3.4 supplier ledger final balance = supBalance',
        srun14 === window.supBalance(DBget().suppliers.find(x => x.id === 'sup-ord14')), 'run=' + srun14);

      window.eval(`
        DB.holds.push({id:'hold-ord14-old', date:'2026-11-01', ts:${_t14}, customerId:null, customerName:'HoldOld14', items:[{name:'X', qty:1, unit:'bag', rate:100, amount:100}], subtotal:100, discount:0, total:100, advance:0, status:'active', notes:''});
        DB.holds.push({id:'hold-ord14-new', date:'2026-11-20', ts:${_t14 - 4*86400000}, customerId:null, customerName:'HoldNew14', items:[{name:'X', qty:1, unit:'bag', rate:100, amount:100}], subtotal:100, discount:0, total:100, advance:0, status:'active', notes:''});
        DB.tempLedger.push({id:'tmp-ord14-old', date:'2026-11-02', ts:${_t14}, type:'in', amount:100, desc:'TempOld14', by:'admin'});
        DB.tempLedger.push({id:'tmp-ord14-new', date:'2026-11-21', ts:${_t14 - 3*86400000}, type:'in', amount:100, desc:'TempNew14', by:'admin'});
        DB.parked.push({id:'park-ord14-old', ts:${_t14 - 2*86400000}, walkin:true, customerName:'', items:[{name:'X', qty:1, rate:100}], discount:0, discMode:'rs'});
        DB.parked.push({id:'park-ord14-new', ts:${_t14}, walkin:true, customerName:'', items:[{name:'Y', qty:1, rate:100}], discount:0, discMode:'rs'});
      `);
      const holdsHtml14 = window.vHolds();
      ok('v1.3.4 holds list newest date first',
        holdsHtml14.indexOf('HoldNew14') >= 0 && holdsHtml14.indexOf('HoldNew14') < holdsHtml14.indexOf('HoldOld14'));
      const tempHtml14 = window.vTempLedger();
      ok('v1.3.4 temp ledger newest date first',
        tempHtml14.indexOf('TempNew14') >= 0 && tempHtml14.indexOf('TempNew14') < tempHtml14.indexOf('TempOld14'));
      const parkHtml14 = window.vParked();
      ok('v1.3.4 parked list newest parked first',
        parkHtml14.indexOf('park-ord14-new') >= 0 && parkHtml14.indexOf('park-ord14-new') < parkHtml14.indexOf('park-ord14-old'));

      window.eval(`
        DB.sales.push({id:'sale-ord14-dup-a', no:'INV-20261110-0007', date:'2026-11-10', ts:${_t14}, customerId:'', customerName:'Walk-in', walkin:true, items:[], subtotal:100, discount:0, total:100, paid:100, due:0, cashPaid:100, method:'cash', by:'admin'});
        DB.sales.push({id:'sale-ord14-dup-b', no:'INV-20261110-0007', date:'2026-11-11', ts:${_t14 - 86400000}, customerId:'', customerName:'Walk-in', walkin:true, items:[], subtotal:100, discount:0, total:100, paid:100, due:0, cashPaid:100, method:'cash', by:'admin'});
      `);
      window.dedupeInvoiceNos();
      const dupA14 = DBget().sales.find(x => x.id === 'sale-ord14-dup-a');
      const dupB14 = DBget().sales.find(x => x.id === 'sale-ord14-dup-b');
      ok('v1.3.4 dedupe: record matching number date keeps it (typed later)',
        dupA14.no === 'INV-20261110-0007' && dupB14.no !== 'INV-20261110-0007',
        'a=' + dupA14.no + ' b=' + dupB14.no);

      // ---- stock audit: v1.3.5 reconstruction ghalat thi (owner ne reject
      // ki: "vertex ka stock 11 q kr diya"); v1.3.6 HONEST audit — sirf asal
      // entries, farq saaf dikhe ----
      resetDB(); await loginAdmin();
      const _t15 = Date.now();
      window.eval(`
        DB.products.push({id:'prd-vtx15', name:'Vertex Test 3Kg', unit:'packet', cost:1850, price:2550, stock:2, adjustOut:4, batches:[{id:'bt-vtx15', qty:2, origQty:5, cost:1850, date:'2026-10-05', ref:'opening balance'}], alertQty:2, active:true, ts:${_t15}});
        DB.purchases.push({id:'pur-vtx15', supplier:'Agri Friend International', date:'2026-09-12', ts:${_t15}, status:'received', noStockAdd:true, total:9250, items:[{pid:'prd-vtx15', name:'Vertex Test 3Kg', qty:5, recQty:5, cost:1850, amount:9250}]});
        DB.sales.push({id:'sale-vtx15-a', no:'INV-VTX-A', date:'2026-11-29', ts:${_t15}, customerId:'', customerName:'Walk-in', walkin:true, items:[{pid:'prd-vtx15', name:'Vertex Test 3Kg', qty:1, rate:2300, cost:1850, amount:2300}], subtotal:2300, discount:0, total:2300, paid:2300, due:0, cashPaid:2300, method:'cash', by:'admin'});
        DB.sales.push({id:'sale-vtx15-b', no:'INV-VTX-B', date:'2026-11-30', ts:${_t15}, customerId:'', customerName:'Walk-in', walkin:true, items:[{pid:'prd-vtx15', name:'Vertex Test 3Kg', qty:2, rate:2300, cost:1850, amount:4600}], subtotal:4600, discount:0, total:4600, paid:4600, due:0, cashPaid:4600, method:'cash', by:'admin'});
        DB.sales.push({id:'sale-vtx15-c', no:'INV-VTX-C', date:'2026-12-08', ts:${_t15}, customerId:'', customerName:'Shoaib Akbar', walkin:false, items:[{pid:'prd-vtx15', name:'Vertex Test 3Kg', qty:2, rate:1850, cost:1850, amount:3700}], subtotal:3700, discount:0, total:3700, paid:0, due:3700, cashPaid:0, method:'credit', by:'admin'});
        DB.products.push({id:'prd-oni15', name:'Onion Test', unit:'kg', cost:100, price:150, stock:35, batches:[{id:'bt-oni15', qty:35, origQty:1035, cost:100, date:'2026-09-01', ref:'opening balance'}], alertQty:10, active:true, ts:${_t15}});
        DB.purchases.push({id:'pur-oni15', supplier:'Local', date:'2026-09-01', ts:${_t15}, status:'received', noStockAdd:true, total:100000, items:[{pid:'prd-oni15', name:'Onion Test', qty:1000, recQty:1000, cost:100, amount:100000}]});
        DB.sales.push({id:'sale-oni15', no:'INV-ONI-A', date:'2026-11-01', ts:${_t15}, customerId:'', customerName:'Walk-in', walkin:true, items:[{pid:'prd-oni15', name:'Onion Test', qty:1000, rate:150, cost:100, amount:150000}], subtotal:150000, discount:0, total:150000, paid:150000, due:0, cashPaid:150000, method:'cash', by:'admin'});
        DB.products.push({id:'prd-nor15', name:'Normal Test', unit:'bag', cost:100, price:150, stock:7, batches:[{id:'bt-nor15', qty:7, origQty:10, cost:100, date:'2026-10-01', ref:'purchase'}], alertQty:2, active:true, ts:${_t15}});
        DB.purchases.push({id:'pur-nor15', supplier:'Local', date:'2026-10-01', ts:${_t15}, status:'received', total:1000, items:[{pid:'prd-nor15', name:'Normal Test', qty:10, recQty:10, cost:100, amount:1000}]});
        DB.sales.push({id:'sale-nor15', no:'INV-NOR-A', date:'2026-11-02', ts:${_t15}, customerId:'', customerName:'Walk-in', walkin:true, items:[{pid:'prd-nor15', name:'Normal Test', qty:3, rate:150, cost:100, amount:450}], subtotal:450, discount:0, total:450, paid:450, due:0, cashPaid:450, method:'cash', by:'admin'});
        DB.products.push({id:'prd-mix15', name:'Mix Test', unit:'pcs', cost:10, price:20, stock:12, batches:[{id:'bt-mix15', qty:2, origQty:10, cost:10, date:'2026-09-01', ref:'opening balance'},{id:'bt-mix15b', qty:10, origQty:10, cost:10, date:'2026-10-15', ref:'purchase Local'}], alertQty:2, active:true, ts:${_t15}});
        DB.purchases.push({id:'pur-mix15a', supplier:'Local', date:'2026-09-01', ts:${_t15}, status:'received', noStockAdd:true, total:100, items:[{pid:'prd-mix15', name:'Mix Test', qty:10, recQty:10, cost:10, amount:100}]});
        DB.purchases.push({id:'pur-mix15b', supplier:'Local', date:'2026-10-15', ts:${_t15}, status:'received', total:100, items:[{pid:'prd-mix15', name:'Mix Test', qty:10, recQty:10, cost:10, amount:100}]});
        DB.sales.push({id:'sale-mix15', no:'INV-MIX-A', date:'2026-11-03', ts:${_t15}, customerId:'', customerName:'Walk-in', walkin:true, items:[{pid:'prd-mix15', name:'Mix Test', qty:8, rate:20, cost:10, amount:160}], subtotal:160, discount:0, total:160, paid:160, due:0, cashPaid:160, method:'cash', by:'admin'});
      `);
      const aVtx15 = window.stockAudit(DBget().products.find(p => p.id === 'prd-vtx15'));
      ok('v1.3.6 honest audit Vertex: IN 5 OUT 5 Expected 0 Actual 2 Diff 2 (koi invented opening nahi)',
        aVtx15.totalIn === 5 && aVtx15.totalOut === 5 && aVtx15.expected === 0 && aVtx15.actual === 2 && aVtx15.diff === 2 && aVtx15.overIn === false,
        JSON.stringify(aVtx15));
      const aOni15 = window.stockAudit(DBget().products.find(p => p.id === 'prd-oni15'));
      ok('v1.3.6 honest audit Onion-like: opening origQty 1035 asal IN, doc dobara nahi gina, diff 0',
        aOni15.diff === 0 && aOni15.expected === 35 && aOni15.totalIn === 1035 && aOni15.totalOut === 1000,
        JSON.stringify(aOni15));
      const aNor15 = window.stockAudit(DBget().products.find(p => p.id === 'prd-nor15'));
      ok('v1.3.6 honest audit normal product (IN 10, OUT 3, stock 7, diff 0)',
        aNor15.diff === 0 && aNor15.totalIn === 10 && aNor15.totalOut === 3 && aNor15.expected === 7,
        JSON.stringify(aNor15));
      const aMix15 = window.stockAudit(DBget().products.find(p => p.id === 'prd-mix15'));
      ok('v1.3.6 honest audit doc+normal mix: opening 10 + purchase 10, doc dobara nahi, diff 0',
        aMix15.diff === 0 && aMix15.totalIn === 20 && aMix15.totalOut === 8 && aMix15.expected === 12,
        JSON.stringify(aMix15));
      window.eval('auditPid="prd-vtx15"; auditQ="";');
      const auditDetail15 = window.vStockAudit();
      ok('v1.3.5 audit header Edit Product button, no literal ${ text',
        auditDetail15.indexOf('Edit Product') >= 0 && auditDetail15.indexOf('${isAdmin') < 0);
      ok('v1.3.6 audit detail shows document record + adjustment record + farq warning',
        auditDetail15.indexOf('sirf record') >= 0 && auditDetail15.indexOf('Stock adjustment record') >= 0 && auditDetail15.indexOf('Farq 2') >= 0);
      const balCells15 = [...auditDetail15.split('All Products Summary')[0].matchAll(/<td class="num"><b>([\d,.-]+)<\/b><\/td>/g)].map(m => m[1]);
      ok('v1.3.6 audit detail running balance ends at Expected 0 (asal entries ka hisaab)',
        balCells15.length > 0 && balCells15[balCells15.length - 1] === '0',
        'balances=' + balCells15.join(','));
      window.eval('auditPid="";');

      // ---- v1.3.6: exact-qty batch deduction + sync resurrection ----
      // Owner case: Vertex batch qty 2, sale qty 2 — batch delete ho jata tha,
      // sync merge doosri copy se qty 2 wali batch wapas le aata tha, stock
      // resurrect. Ab zero-qty batch record rehta hai.
      const _res16 = window.eval(`(function(){
        const older={id:'prd-res16',name:'Res Test',unit:'packet',cost:100,price:150,stock:2,active:true,ts:1000,
          batches:[{id:'bt-res16',qty:2,origQty:5,cost:100,date:'2026-10-05',ref:'opening balance'}]};
        const newer=JSON.parse(JSON.stringify(older)); newer.ts=2000;
        const used=consumeFIFO(newer,2,'');
        const afterConsume={stock:newer.stock,batches:newer.batches.map(b=>b.id+':'+b.qty),usedQty:used.reduce((a,u)=>a+u.qty,0)};
        const merged=mergeProductRecords(older,newer);
        const mergedRev=mergeProductRecords(newer,older);
        return {afterConsume:afterConsume,mergedStock:merged.stock,mergedRevStock:mergedRev.stock,
          mergedBatches:merged.batches.map(b=>b.id+':'+b.qty)};
      })()`);
      ok('v1.3.6 exact-qty batch sale deducts to stock 0, zero batch retained',
        _res16.afterConsume.stock===0 && _res16.afterConsume.usedQty===2 && _res16.afterConsume.batches.join(',')==='bt-res16:0',
        JSON.stringify(_res16));
      ok('v1.3.6 sync merge does NOT resurrect consumed batch (both directions)',
        _res16.mergedStock===0 && _res16.mergedRevStock===0,
        JSON.stringify(_res16));

      // ---- v1.3.6: stock adjust 2->0 waqai apply ho, adjustOut aik dafa ----
      window.eval(`
        DB.products.push({id:'prd-adj16',name:'Adj Test',unit:'packet',cost:1850,price:2550,stock:2,adjustOut:4,batches:[{id:'bt-adj16',qty:2,origQty:5,cost:1850,date:'2026-10-05',ref:'opening balance'}],alertQty:2,active:true,ts:Date.now()});
        DB.purchases.push({id:'pur-adj16',supplier:'Agri Friend International',date:'2026-09-12',ts:Date.now(),status:'received',noStockAdd:true,total:9250,items:[{pid:'prd-adj16',name:'Adj Test',qty:5,recQty:5,cost:1850,amount:9250}]});
        DB.sales.push({id:'sale-adj16',no:'INV-ADJ-A',date:'2026-12-08',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-adj16',name:'Adj Test',qty:5,rate:1850,cost:1850,amount:9250}],subtotal:9250,discount:0,total:9250,paid:9250,due:0,cashPaid:9250,method:'cash',by:'admin'});
      `);
      window.adjustStock('prd-adj16');
      doc.getElementById('adj-qty').value='0';
      window.doAdjust('prd-adj16');
      const _adj16=DBget().products.find(x=>x.id==='prd-adj16');
      ok('v1.3.6 doAdjust 2->0 applies to stock+batch, adjustOut recorded once',
        _adj16.stock===0 && _adj16.batches[0].qty===0 && _adj16.adjustOut===6,
        JSON.stringify(_adj16));
      const _aAdj16=window.stockAudit(_adj16);
      ok('v1.3.6 after adjust Vertex-like audit diff 0 (IN 5 OUT 5 Actual 0)',
        _aAdj16.totalIn===5 && _aAdj16.totalOut===5 && _aAdj16.actual===0 && _aAdj16.diff===0,
        JSON.stringify(_aAdj16));

      // ---- v1.3.6: stock purchase se zyada — adjust guard + audit flag ----
      window.eval('window.__confirm16=[]; window.confirm=function(m){window.__confirm16.push(m);return false;};');
      window.adjustStock('prd-adj16');
      doc.getElementById('adj-qty').value='9';
      window.doAdjust('prd-adj16');
      const _adj16b=DBget().products.find(x=>x.id==='prd-adj16');
      ok('v1.3.6 adjust above IN (9 > 5) warns and cancel blocks it',
        _adj16b.stock===0 && window.eval('window.__confirm16.length')===1 &&
        String(window.eval('window.__confirm16[0]')).indexOf('purchase/opening se zyada')>=0,
        'stock='+_adj16b.stock);
      window.eval('window.confirm=function(){return true;};');
      window.adjustStock('prd-adj16');
      doc.getElementById('adj-qty').value='9';
      window.doAdjust('prd-adj16');
      const _adj16c=DBget().products.find(x=>x.id==='prd-adj16');
      const _aOver16=window.stockAudit(_adj16c);
      ok('v1.3.6 owner confirm par adjust above IN ho sakta hai, audit flag lagta hai',
        _adj16c.stock===9 && _aOver16.overIn===true,
        'stock='+_adj16c.stock+' audit='+JSON.stringify(_aOver16));
      window.eval('auditPid="prd-adj16"; auditQ="";');
      const _overHtml16=window.vStockAudit();
      ok('v1.3.6 audit detail+summary stock>IN warning dikhata hai',
        _overHtml16.indexOf('Stock purchase/opening se zyada hai')>=0 && _overHtml16.indexOf('stock purchase se zyada')>=0);
      window.eval('auditPid=""; window.confirm=function(){return true;};');

      // ---- v1.3.6: Lambda-like reversal batch record-only (asal data Methra/Shaljam se sabit) ----
      window.eval(`
        DB.products.push({id:'prd-lam16',name:'Lambda Test',unit:'bottle',cost:100,price:150,stock:37,batches:[{id:'bt-lam16a',qty:36,origQty:40,cost:100,date:'2026-10-05',ref:'opening balance'},{id:'bt-lam16b',qty:1,origQty:1,cost:100,date:'2026-11-24',ref:'sale INV-20261004-0007 reversal'}],alertQty:2,active:true,ts:Date.now()});
        DB.purchases.push({id:'pur-lam16',supplier:'Local',date:'2026-10-01',ts:Date.now(),status:'received',noStockAdd:true,total:4000,items:[{pid:'prd-lam16',name:'Lambda Test',qty:40,recQty:40,cost:100,amount:4000}]});
        DB.sales.push({id:'sale-lam16',no:'INV-LAM-A',date:'2026-11-01',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-lam16',name:'Lambda Test',qty:4,rate:150,cost:100,amount:600}],subtotal:600,discount:0,total:600,paid:600,due:0,cashPaid:600,method:'cash',by:'admin'});
      `);
      const _aLam16=window.stockAudit(DBget().products.find(x=>x.id==='prd-lam16'));
      ok('v1.3.6 Lambda-like audit IN 40 OUT 4 Expected 36 Actual 37 Diff 1 (reversal record-only, invented IN nahi)',
        _aLam16.totalIn===40 && _aLam16.totalOut===4 && _aLam16.expected===36 && _aLam16.actual===37 && _aLam16.diff===1,
        JSON.stringify(_aLam16));

      // ---- v1.3.7: audit unit conversion bag->kg (owner: "ye jo 8 hy ye
      // bori hy, aik bori 50kg ki hy") — Urea/DAP asal data jaisa case ----
      window.eval(`
        DB.products.push({id:'prd-urea17',name:'Urea Test',unit:'kg',cost:4638,price:95,stock:0,batches:[],alertQty:50,active:true,ts:Date.now()});
        DB.purchases.push({id:'pur-urea17a',supplier:'Mushtaq FFC',date:'2026-09-15',ts:Date.now(),status:'received',total:87020,items:[{pid:'prd-urea17',name:'Urea Test',qty:19,recQty:19,unit:'bag',cost:4580,amount:87020}]});
        DB.purchases.push({id:'pur-urea17b',supplier:'Mushtaq FFC',date:'2026-10-02',ts:Date.now(),status:'received',total:37120,items:[{pid:'prd-urea17',name:'Urea Test',qty:8,recQty:8,unit:'bag',cost:4640,amount:37120}]});
        DB.purchases.push({id:'pur-urea17c',supplier:'Mushtaq FFC',date:'2026-10-21',ts:Date.now(),status:'received',total:27300,items:[{pid:'prd-urea17',name:'Urea Test',qty:300,recQty:300,unit:'kg',cost:91,amount:27300}]});
        DB.purchases.push({id:'pur-urea17d',supplier:'Sultani Traders',date:'2026-10-28',ts:Date.now(),status:'received',total:32550,items:[{pid:'prd-urea17',name:'Urea Test',qty:350,recQty:350,unit:'kg',cost:93,amount:32550}]});
        DB.sales.push({id:'sale-urea17a',no:'INV-UR-A',date:'2026-10-02',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-urea17',name:'Urea Test',qty:15,unit:'bag',rate:4750,cost:4633,amount:71250}],subtotal:71250,discount:0,total:71250,paid:71250,due:0,cashPaid:71250,method:'cash',by:'admin'});
        DB.sales.push({id:'sale-urea17b',no:'INV-UR-B',date:'2026-10-03',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-urea17',name:'Urea Test',qty:1,unit:'bag',rate:4750,cost:4638,amount:4750}],subtotal:4750,discount:0,total:4750,paid:4750,due:0,cashPaid:4750,method:'cash',by:'admin'});
        DB.sales.push({id:'sale-urea17c',no:'INV-UR-C',date:'2026-11-01',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-urea17',name:'Urea Test',qty:1200,unit:'kg',rate:95,cost:92,amount:114000}],subtotal:114000,discount:0,total:114000,paid:114000,due:0,cashPaid:114000,method:'cash',by:'admin'});
        DB.products.push({id:'prd-dap17',name:'DAP Test',unit:'kg',cost:342,price:346,stock:0,batches:[],alertQty:50,active:true,ts:Date.now()});
        DB.purchases.push({id:'pur-dap17a',supplier:'Mushtaq FFC',date:'2026-09-22',ts:Date.now(),status:'received',total:34250,items:[{pid:'prd-dap17',name:'DAP Test',qty:2,recQty:2,unit:'bag',cost:17125,amount:34250}]});
        DB.purchases.push({id:'pur-dap17b',supplier:'Sultani Traders',date:'2026-10-28',ts:Date.now(),status:'received',total:68400,items:[{pid:'prd-dap17',name:'DAP Test',qty:200,recQty:200,unit:'kg',cost:342,amount:68400}]});
        DB.sales.push({id:'sale-dap17a',no:'INV-DAP-A',date:'2026-10-02',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-dap17',name:'DAP Test',qty:0.5,unit:'bag',rate:17600,cost:17125,amount:8800}],subtotal:8800,discount:0,total:8800,paid:8800,due:0,cashPaid:8800,method:'cash',by:'admin'});
        DB.sales.push({id:'sale-dap17b',no:'INV-DAP-B',date:'2026-11-01',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-dap17',name:'DAP Test',qty:275,unit:'kg',rate:346,cost:342,amount:95150}],subtotal:95150,discount:0,total:95150,paid:95150,due:0,cashPaid:95150,method:'cash',by:'admin'});
        DB.products.push({id:'prd-losan17',name:'Losan Test',unit:'kg',cost:1388,price:1500,stock:0,batches:[],alertQty:10,active:true,ts:Date.now()});
        DB.purchases.push({id:'pur-losan17',supplier:'Local',date:'2026-10-05',ts:Date.now(),status:'received',total:103350,items:[{pid:'prd-losan17',name:'Losan Test',qty:75,recQty:75,unit:'bag',cost:1378,amount:103350}]});
        DB.sales.push({id:'sale-losan17',no:'INV-LOS-A',date:'2026-11-01',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-losan17',name:'Losan Test',qty:75,unit:'kg',rate:1500,cost:1378,amount:112500}],subtotal:112500,discount:0,total:112500,paid:112500,due:0,cashPaid:112500,method:'cash',by:'admin'});
      `);
      const _aUrea17=window.stockAudit(DBget().products.find(x=>x.id==='prd-urea17'));
      ok('v1.3.7 Urea audit bag x50: IN 2000 OUT 2000 Diff 0 (19+8 bag, 15+1 bag sale, kg mix)',
        _aUrea17.totalIn===2000 && _aUrea17.totalOut===2000 && _aUrea17.expected===0 && _aUrea17.diff===0,
        JSON.stringify(_aUrea17));
      const _aDap17=window.stockAudit(DBget().products.find(x=>x.id==='prd-dap17'));
      ok('v1.3.7 DAP audit bag x50 + fractional bag sale: IN 300 OUT 300 Diff 0',
        _aDap17.totalIn===300 && _aDap17.totalOut===300 && _aDap17.diff===0,
        JSON.stringify(_aDap17));
      const _aLosan17=window.stockAudit(DBget().products.find(x=>x.id==='prd-losan17'));
      ok('v1.3.7 sirf label bag, qeemat per-kg (Losan) — conversion NAHI, IN 75 Diff 0',
        _aLosan17.totalIn===75 && _aLosan17.totalOut===75 && _aLosan17.diff===0,
        JSON.stringify(_aLosan17));
      window.eval('auditPid="prd-urea17"; auditQ="";');
      const _ureaHtml17=window.vStockAudit();
      ok('v1.3.7 audit detail bag conversion label dikhata hai (19 bag x 50 kg)',
        _ureaHtml17.indexOf('19 bag × 50 kg')>=0 && _ureaHtml17.indexOf('15 bag × 50 kg')>=0);
      window.eval('auditPid="prd-vtx15"; auditQ="";');
      const _vtxHtml17=window.vStockAudit();
      ok('v1.3.7 challan row sirf-record label, opening row IN-me-sirf-ye label (double count nahi lagta)',
        _vtxHtml17.indexOf('sirf record — wahi maal jo upar opening me gina gaya, IN me dobara NAHI joda')>=0 &&
        _vtxHtml17.indexOf('challan wala maal yehi hai — IN me sirf ye gina gaya')>=0);
      window.eval('auditPid="";');

      // ---- v1.3.8: log-proven adjustment/supplier-return OUT (owner 20 Dec
      // Kalia/TM Canola/Super Raya/Khal farq; TM 6 + Raya 9 supplier return) ----
      window.eval(`
        DB.products.push({id:'prd-kalia18',name:'Kalia Test 8Kg',unit:'bag',cost:1550,price:2300,stock:0,batches:[{id:'bt-kalia18',qty:0,origQty:10,cost:1550,date:'2026-10-05',ref:'opening balance'}],alertQty:3,active:true,ts:Date.now()});
        DB.sales.push({id:'sale-kalia18',no:'INV-KAL-A',date:'2026-11-20',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-kalia18',name:'Kalia Test 8Kg',qty:10,rate:2300,cost:1550,amount:23000}],subtotal:23000,discount:0,total:23000,paid:23000,due:0,cashPaid:23000,method:'cash',by:'admin'});
        DB.products.push({id:'prd-tm18',name:'TM Test 2Kg',unit:'packet',cost:1500,price:2300,stock:0,batches:[{id:'bt-tm18',qty:0,origQty:10,cost:1500,date:'2026-10-05',ref:'opening balance'}],alertQty:3,active:true,ts:Date.now()});
        DB.sales.push({id:'sale-tm18',no:'INV-TM-A',date:'2026-10-21',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-tm18',name:'TM Test 2Kg',qty:4,rate:2300,cost:1500,amount:9200}],subtotal:9200,discount:0,total:9200,paid:9200,due:0,cashPaid:9200,method:'cash',by:'admin'});
        DB.logs.unshift({ts:Date.now(),user:'system',action:'Stock adjusted',ref:'TM Test 2Kg: 6 → 0 (Supplier return, owner confirmed 20 Dec 2026)'});
        DB.products.push({id:'prd-raya18',name:'Raya Test 2Kg',unit:'packet',cost:1150,price:1800,stock:0,batches:[{id:'bt-raya18',qty:0,origQty:10,cost:1150,date:'2026-10-05',ref:'opening balance'}],alertQty:3,active:true,ts:Date.now()});
        DB.sales.push({id:'sale-raya18',no:'INV-RAY-A',date:'2026-10-16',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-raya18',name:'Raya Test 2Kg',qty:1,rate:1800,cost:1150,amount:1800}],subtotal:1800,discount:0,total:1800,paid:1800,due:0,cashPaid:1800,method:'cash',by:'admin'});
        DB.logs.unshift({ts:Date.now(),user:'system',action:'Stock adjusted',ref:'Raya Test 2Kg: 9 → 0 (Supplier return, owner confirmed 20 Dec 2026)'});
        DB.products.push({id:'prd-khal18',name:'Khal Test',unit:'kg',cost:101,price:105,stock:0,batches:[{id:'bt-khal18',qty:0,origQty:170,cost:92.95,date:'2026-09-22',ref:'purchase SIDAM DAFTARY'}],alertQty:34,active:true,ts:Date.now()});
        DB.purchases.push({id:'pur-khal18a',supplier:'SIDAM DAFTARY',date:'2026-09-22',ts:Date.now(),status:'received',total:15804,advance:15804,balance:0,items:[{pid:'prd-khal18',name:'Khal Test',qty:170,recQty:170,unit:'kg',cost:92.95,amount:15802}]});
        DB.purchases.push({id:'pur-khal18b',supplier:'SIDAM DAFTARY',date:'2026-10-28',ts:Date.now(),status:'received',total:55000,advance:55000,balance:0,items:[{pid:'prd-khal18',name:'Khal Test',qty:544,recQty:544,unit:'kg',cost:101,amount:54944}]});
        DB.sales.push({id:'sale-khal18',no:'INV-KH-A',date:'2026-11-12',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-khal18',name:'Khal Test',qty:709.5,unit:'kg',rate:105,cost:101,amount:74497.5}],subtotal:74497.5,discount:0,total:74497.5,paid:74497.5,due:0,cashPaid:74497.5,method:'cash',by:'admin'});
        DB.logs.unshift({ts:Date.now(),user:'system',action:'Stock adjusted',ref:'KHAL TEST: 4.5 → 0 (Physical count)'});
        DB.products.push({id:'prd-vtx18',name:'Vertex Test18 3Kg',unit:'packet',cost:1850,price:2550,stock:0,adjustOut:6,batches:[{id:'bt-vtx18',qty:0,origQty:5,cost:1850,date:'2026-10-05',ref:'opening balance'}],alertQty:2,active:true,ts:Date.now()});
        DB.sales.push({id:'sale-vtx18',no:'INV-VTX18',date:'2026-12-08',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-vtx18',name:'Vertex Test18 3Kg',qty:5,rate:1850,cost:1850,amount:9250}],subtotal:9250,discount:0,total:9250,paid:9250,due:0,cashPaid:9250,method:'cash',by:'admin'});
        DB.logs.unshift({ts:Date.now()-3000,user:'Adnan Akbar (admin)',action:'Stock adjusted',ref:'Vertex Test18 3Kg: 2 → 0 (Physical count)'});
        DB.logs.unshift({ts:Date.now()-2000,user:'Adnan Akbar (admin)',action:'Stock adjusted',ref:'Vertex Test18 3Kg: 2 → 0 (Physical count)'});
        DB.logs.unshift({ts:Date.now()-1000,user:'Adnan Akbar (admin)',action:'Stock adjusted',ref:'Vertex Test18 3Kg: 2 → 0 (Physical count)'});
        migrateDB();
      `);
      const _aKalia18=window.stockAudit(DBget().products.find(x=>x.id==='prd-kalia18'));
      ok('v1.3.8 Kalia audit opening 10 bika 10 Diff 0',
        _aKalia18.totalIn===10 && _aKalia18.totalOut===10 && _aKalia18.diff===0, JSON.stringify(_aKalia18));
      const _aTm18=window.stockAudit(DBget().products.find(x=>x.id==='prd-tm18'));
      ok('v1.3.8 TM audit opening 10 bika 4 return 6 (log-proven) Diff 0',
        _aTm18.totalIn===10 && _aTm18.salesOut===4 && _aTm18.adjApplied===6 && _aTm18.totalOut===10 && _aTm18.diff===0, JSON.stringify(_aTm18));
      const _aRaya18=window.stockAudit(DBget().products.find(x=>x.id==='prd-raya18'));
      ok('v1.3.8 Super Raya audit opening 10 bika 1 return 9 (log-proven) Diff 0',
        _aRaya18.totalIn===10 && _aRaya18.salesOut===1 && _aRaya18.adjApplied===9 && _aRaya18.totalOut===10 && _aRaya18.diff===0, JSON.stringify(_aRaya18));
      const _aKhal18=window.stockAudit(DBget().products.find(x=>x.id==='prd-khal18'));
      ok('v1.3.8 Khal audit IN 714 bika 709.5 adjust 4.5 (log-proven) Diff 0',
        _aKhal18.totalIn===714 && _aKhal18.salesOut===709.5 && _aKhal18.adjApplied===4.5 && _aKhal18.totalOut===714 && _aKhal18.diff===0, JSON.stringify(_aKhal18));
      const _aVtx18=window.stockAudit(DBget().products.find(x=>x.id==='prd-vtx18'));
      ok('v1.3.8 Vertex poisoned logs/counter: shortfall 0, adjApplied 0, IN 5 OUT 5 Diff 0',
        _aVtx18.totalIn===5 && _aVtx18.totalOut===5 && _aVtx18.adjLogOut===6 && _aVtx18.adjApplied===0 && _aVtx18.diff===0, JSON.stringify(_aVtx18));
      window.eval('auditPid="prd-tm18"; auditQ="";');
      const _tmHtml18=window.vStockAudit();
      ok('v1.3.9 audit detail supplier-return row durable record ke saath dikhata hai',
        _tmHtml18.indexOf('Stock adjustment / supplier return (durable record: 6 → 0)')>=0);
      window.eval('auditPid="";');

      // ---- v1.3.9 PERMANENT: log eviction + sync merge regression ----
      const _ev19=window.eval(`(function(){
        const before=['prd-tm18','prd-raya18','prd-khal18','prd-vtx18'].map(id=>stockAudit(DB.products.find(x=>x.id===id)).diff);
        DB.logs.length=0; /* 800-log cap eviction simulation */
        migrateDB();
        const after=['prd-tm18','prd-raya18','prd-khal18','prd-vtx18'].map(id=>stockAudit(DB.products.find(x=>x.id===id)).diff);
        const moves=(DB.stockMoves||[]).filter(m=>['prd-tm18','prd-raya18','prd-khal18'].indexOf(m.pid)>=0).length;
        return {before:before, after:after, moves:moves};
      })()`);
      ok('v1.3.9 log eviction ke baad bhi TM/Raya/Khal/Vertex Diff 0 (durable stockMoves)',
        JSON.stringify(_ev19.after)==='[0,0,0,0]' && _ev19.moves===3, JSON.stringify(_ev19));
      const _mg19=window.eval(`(function(){
        /* purani phone copy: purchase item bina pid, stockMoves nahi, ts naya */
        const remote=JSON.parse(JSON.stringify(DB));
        const rp=remote.purchases.find(o=>o.id==='pur-khal18a');
        delete rp.items[0].pid; rp.ts=Date.now()+60000;
        remote.stockMoves=[];
        mergeSheetDB(remote, Date.now());
        migrateDB();
        const lp=DB.purchases.find(o=>o.id==='pur-khal18a');
        const tm=stockAudit(DB.products.find(x=>x.id==='prd-tm18'));
        return {pid:lp.items[0].pid, tmDiff:tm.diff, moves:(DB.stockMoves||[]).length};
      })()`);
      const _mx19=window.eval(`(function(){
        DB.products.push({id:'prd-gajar19',name:'Gajar Test',unit:'gm',cost:1,price:2,stock:323,batches:[{id:'bt-gajar19',qty:286,origQty:963,cost:1,date:'2026-10-05',ref:'opening balance'},{id:'bt-gajar19b',qty:37,origQty:37,cost:1,date:'2026-10-06',ref:'physical verification (increase)'}],alertQty:10,active:true,ts:Date.now()});
        DB.purchases.push({id:'pur-gajar19',supplier:'Razaq',date:'2026-09-14',ts:Date.now(),status:'received',noStockAdd:true,total:1000,items:[{pid:'prd-gajar19',name:'Gajar Test',qty:1000,recQty:1000,cost:1,amount:1000}]});
        DB.sales.push({id:'sale-gajar19',no:'INV-GAJ-A',date:'2026-10-02',ts:Date.now(),customerId:'',customerName:'Walk-in',walkin:true,items:[{pid:'prd-gajar19',name:'Gajar Test',qty:677,rate:2,cost:1,amount:1354}],subtotal:1354,discount:0,total:1354,paid:1354,due:0,cashPaid:1354,method:'cash',by:'admin'});
        return stockAudit(DB.products.find(x=>x.id==='prd-gajar19'));
      })()`);
      ok('v1.3.9 opening net snapshot vs challan: IN=max(opening,challan)=1000 Diff 0, invented nahi',
        _mx19.totalIn===1000 && _mx19.diff===0, JSON.stringify(_mx19));
      ok('v1.3.9 sync merge purani copy se linking/stockMoves regress nahi hote',
        _mg19.pid==='prd-khal18' && _mg19.tmDiff===0 && _mg19.moves>=3, JSON.stringify(_mg19));

      // ---- v1.3.6 sweep: hold reservation flag (reload par phantom stock) ----
      const _hold16=window.eval(`(function(){
        DB.products.push({id:'prd-hold16',name:'Hold Test',unit:'bag',cost:100,price:150,stock:10,batches:[{id:'bt-hold16',qty:10,origQty:10,cost:100,date:'2026-12-01',ref:'purchase Local'}],alertQty:2,active:true,ts:Date.now()});
        DB.holds.push({id:'hold-16',date:'2026-12-15',ts:Date.now(),customerId:null,customerName:'Walk-in',items:[{pid:'prd-hold16',name:'Hold Test',qty:4,unit:'bag',rate:150,amount:600}],subtotal:600,discount:0,total:600,advance:0,status:'active',stockDeducted:false,advancePayId:null});
        migrateDB();
        const h=DB.holds.find(x=>x.id==='hold-16');
        const p=DB.products.find(x=>x.id==='prd-hold16');
        return {flag:h.stockDeducted, held:heldQty(p.id), avail:availStock(p)};
      })()`);
      ok('v1.3.6 hold reservation survives migrateDB (held 4, avail 6, no phantom)',
        _hold16.flag===false && _hold16.held===4 && _hold16.avail===6, JSON.stringify(_hold16));

      // ---- v1.3.6 sweep: purchase return ke baad re-receive free stock nahi ----
      const _pret16=window.eval(`(function(){
        DB.products.push({id:'prd-pret16',name:'Pret Test',unit:'bag',cost:100,price:150,stock:6,batches:[{id:'bt-pret16',qty:6,origQty:10,cost:100,date:'2026-12-01',ref:'purchase Local'}],alertQty:2,active:true,ts:Date.now()});
        const o={id:'pur-pret16',supplier:'Local',date:'2026-12-01',ts:Date.now(),status:'partial',total:600,goodsTotal:600,landed:0,advance:0,balance:600,
          items:[{pid:'prd-pret16',name:'Pret Test',qty:10,recQty:6,returnedQty:4,cost:100,amount:600,unit:'bag',batchIds:[{bid:'bt-pret16',qty:6}]}]};
        DB.purchases.push(o);
        const any=applyPurchaseStock(o,()=>4);
        const p=DB.products.find(x=>x.id==='prd-pret16');
        return {any:any, stock:p.stock, recQty:o.items[0].recQty};
      })()`);
      ok('v1.3.6 returned qty dobara receive nahi hoti (free stock band)',
        _pret16.stock===6 && _pret16.recQty===6, JSON.stringify(_pret16));

      // ---- v1.3.6 sweep: unit mismatch par any=false (purchase lock nahi) ----
      const _unit16=window.eval(`(function(){
        DB.products.push({id:'prd-unit16',name:'Unit Test',unit:'packet',cost:100,price:150,stock:0,batches:[],alertQty:2,active:true,ts:Date.now()});
        const o={id:'pur-unit16',supplier:'Local',date:'2026-12-01',ts:Date.now(),status:'ordered',total:1000,goodsTotal:1000,landed:0,
          items:[{pid:'prd-unit16',name:'Unit Test',qty:10,recQty:0,cost:100,amount:1000,unit:'bag'}]};
        DB.purchases.push(o);
        const any=applyPurchaseStock(o,()=>10);
        return {any:any, recQty:o.items[0].recQty};
      })()`);
      ok('v1.3.6 unit mismatch receive nahi, any=false',
        _unit16.any===false && _unit16.recQty===0, JSON.stringify(_unit16));

      // ---- v1.3.6 sweep: merge name collision + transfer repoint ----
      const _merge16=window.eval(`(function(){
        DB.products.push({id:'prd-mg16a',name:'Mg A',unit:'bag',cost:100,price:150,stock:1,batches:[{id:'bt-mg16a',qty:1,origQty:1,cost:100,date:'2026-12-01',ref:'purchase'}],alertQty:2,active:true,ts:Date.now()});
        DB.products.push({id:'prd-mg16b',name:'Mg B',unit:'bag',cost:100,price:150,stock:1,batches:[{id:'bt-mg16b',qty:1,origQty:1,cost:100,date:'2026-12-01',ref:'purchase'}],alertQty:2,active:true,ts:Date.now()});
        DB.products.push({id:'prd-mg16c',name:'Mg Other',unit:'bag',cost:100,price:150,stock:0,batches:[],alertQty:2,active:true,ts:Date.now()});
        const bad=mergeProducts('prd-mg16a','prd-mg16b','Mg Other');
        DB.stockTransfers=DB.stockTransfers||[];
        DB.stockTransfers.push({id:'tr-16',productId:'prd-mg16a',productName:'Mg A',qty:1,ts:1});
        const good=mergeProducts('prd-mg16a','prd-mg16b','Mg AB');
        const tr=DB.stockTransfers.find(x=>x.id==='tr-16');
        return {badOk:bad.ok, goodOk:good.ok, trPid:tr.productId};
      })()`);
      ok('v1.3.6 merge name collision blocked, transfer repointed',
        _merge16.badOk===false && _merge16.goodOk===true && _merge16.trPid==='prd-mg16b', JSON.stringify(_merge16));

      // ---- v1.3.6 sweep: low stock sellable qty (expired stock alert) ----
      const _low16=window.eval(`(function(){
        DB.products.push({id:'prd-low16',name:'Low Test',unit:'bag',cost:100,price:150,stock:10,batches:[{id:'bt-low16',qty:10,origQty:10,cost:100,date:'2026-01-01',ref:'purchase',expiry:'2026-06-01'}],alertQty:5,active:true,ts:Date.now()});
        const p=DB.products.find(x=>x.id==='prd-low16');
        return {sellable:wh_sellableQty(p)};
      })()`);
      ok('v1.3.6 expired-only stock sellable 0 (low-stock alert ayega)',
        _low16.sellable===0, JSON.stringify(_low16));

      // ---- v1.3.6 sweep money: mergePick future-ts, aliases union, no-batch stock ----
      const _mp16=window.eval(`(function(){
        const future={id:'x',ts:Date.now()+10*365*86400000,name:'Future'};
        const normal={id:'x',ts:Date.now()+60000,name:'Normal'};
        const pick=mergePick(future,normal);
        const a={id:'prd-al16',name:'Al',unit:'bag',stock:50,batches:[],aliases:['Old Name'],ts:1000};
        const b={id:'prd-al16',name:'Al',unit:'bag',stock:50,batches:[],aliases:['Older Name'],ts:2000};
        const m=mergeProductRecords(a,b);
        return {pick:pick.name, stock:m.stock, aliases:m.aliases.sort().join(',')};
      })()`);
      ok('v1.3.6 mergePick future-ts clamp + aliases union + no-batch stock mehfooz',
        _mp16.stock===50 && _mp16.aliases==='Old Name,Older Name', JSON.stringify(_mp16));

      // ---- v1.3.6 sweep money: backdated invoice number entry date se ----
      const _inv16=window.eval(`nextInvoiceNo('2026-12-08')`);
      ok('v1.3.6 backdated sale invoice number sale date se banta hai',
        _inv16.indexOf('20261208')>=0, _inv16);

      // ---- v1.3.5 mobile label + window drag + mobile box CSS ----
      ok('v1.3.5 statusbar version span has id for mobile label', html.indexOf('id="st-ver"') >= 0);
      ok('v1.3.5 bridge relabels statusbar to -mobile when __MOBILE_POS__',
        html.indexOf('_fixVerLabel') >= 0 && html.indexOf("'-mobile'") >= 0);
      window.eval('window.__MOBILE_POS__ = "1.3.6"; _fixVerLabel();');
      ok('v1.3.5 mobile label shows v1.3.6-mobile',
        doc.getElementById('st-ver').textContent.indexOf('v1.3.6-mobile') >= 0,
        doc.getElementById('st-ver').textContent);
      window.eval('delete window.__MOBILE_POS__;');
      ok('v1.3.5 drag handler covers topbar + side-brand + statusbar, pointerdown+mousedown',
        html.indexOf("closest('#topbar, .side-brand, #statusbar')") >= 0 &&
        html.indexOf("addEventListener('pointerdown', _tryDrag)") >= 0 &&
        html.indexOf("addEventListener('mousedown', _tryDrag)") >= 0);
      window.eval(`
        window.__dragCalls = [];
        window.__TAURI__ = { core: { invoke: function(cmd){ window.__dragCalls.push(cmd); return Promise.resolve(); } } };
      `);
      const _tbTitle = doc.querySelector('#topbar h2') || doc.getElementById('view-title') || doc.querySelector('#topbar span');
      _tbTitle.dispatchEvent(new window.MouseEvent('mousedown', {bubbles:true, button:0}));
      const _tbBtn = doc.querySelector('#topbar button');
      if(_tbBtn) _tbBtn.dispatchEvent(new window.MouseEvent('mousedown', {bubbles:true, button:0}));
      const _st = doc.getElementById('statusbar');
      if(_st) _st.dispatchEvent(new window.MouseEvent('mousedown', {bubbles:true, button:0}));
      await wait(50);
      ok('v1.3.5 drag fires win_start_dragging on non-interactive topbar target, ignores buttons',
        window.__dragCalls.filter(c => c === 'win_start_dragging').length === 1,
        JSON.stringify(window.__dragCalls));
      window.eval('delete window.__TAURI__; delete window.__dragCalls;');

      // ---- v1.3.5 sab products linked: har collection ka repair ----
      resetDB(); await loginAdmin();
      window.eval(`
        DB.products.push({id:'prd-lnk15', name:'Link Test Urea', unit:'bag', cost:100, price:150, stock:10, batches:[], alertQty:1, active:true, ts:Date.now()});
        DB.products.push({id:'prd-lnk15b', name:'Link Dup', unit:'pcs', cost:10, price:20, stock:1, batches:[], alertQty:1, active:true, ts:Date.now()});
        DB.products.push({id:'prd-lnk15c', name:'link dup', unit:'pcs', cost:10, price:20, stock:1, batches:[], alertQty:1, active:true, ts:Date.now()});
        DB.sales.push({id:'sale-lnk15', no:'INV-LNK-A', date:todayStr(), ts:Date.now(), customerId:'', customerName:'Walk-in', walkin:true, items:[{name:'LINK TEST UREA', qty:1, rate:150, cost:100, amount:150},{pid:'prd-lnk15', name:'Purana Naam Urea', qty:1, rate:150, cost:100, amount:150},{pid:'prd-gone15', name:'Link Test Urea', qty:1, rate:150, cost:100, amount:150},{name:'Link Dup', qty:1, rate:20, cost:10, amount:20}], subtotal:470, discount:0, total:470, paid:470, due:0, cashPaid:470, method:'cash', by:'admin'});
        DB.purchases.push({id:'pur-lnk15', supplier:'Local', date:todayStr(), ts:Date.now(), status:'received', total:100, items:[{name:'link test urea', qty:1, recQty:1, cost:100, amount:100}]});
        DB.holds.push({id:'hold-lnk15', date:todayStr(), ts:Date.now(), customerId:null, customerName:'Hold Link', items:[{name:'Link Test Urea', qty:1, unit:'bag', rate:150, amount:150}], subtotal:150, discount:0, total:150, advance:0, status:'active', notes:''});
        DB.parked.push({id:'park-lnk15', ts:Date.now(), date:todayStr(), customerId:null, customerName:'', walkin:true, items:[{name:'LINK TEST UREA', qty:1, rate:150}], discount:0, discMode:'rs', method:'cash'});
        migrateDB();
      `);
      const _sl15 = DBget().sales.find(x => x.id === 'sale-lnk15');
      ok('v1.3.5 linking: sale items missing/invalid pid linked, stale name refreshed, ambiguous left',
        _sl15.items[0].pid === 'prd-lnk15' && _sl15.items[0].name === 'Link Test Urea' &&
        _sl15.items[1].pid === 'prd-lnk15' && _sl15.items[1].name === 'Link Test Urea' &&
        _sl15.items[2].pid === 'prd-lnk15' && !_sl15.items[3].pid,
        JSON.stringify(_sl15.items.map(it => [it.name, it.pid || null])));
      ok('v1.3.5 linking: purchase/hold/parked items linked + name refreshed',
        DBget().purchases.find(x => x.id === 'pur-lnk15').items[0].pid === 'prd-lnk15' &&
        DBget().holds.find(x => x.id === 'hold-lnk15').items[0].pid === 'prd-lnk15' &&
        DBget().parked.find(x => x.id === 'park-lnk15').items[0].pid === 'prd-lnk15' &&
        DBget().parked.find(x => x.id === 'park-lnk15').items[0].name === 'Link Test Urea');

      // ---- v1.3.5 full-app bug hunt fixes (money paths) ----
      resetDB(); await loginAdmin();
      window.eval(`
        DB.products.push({id:'prd-ld15', name:'Landed Test', unit:'bag', cost:100, price:200, stock:0, batches:[], alertQty:1, active:true, ts:Date.now()});
        DB.purchases.push({id:'pur-ld15', supplier:'Local', date:todayStr(), ts:Date.now(), status:'ordered', goodsTotal:1000, landed:100, total:1100, advance:1100, balance:0,
          items:[{pid:'prd-ld15', name:'Landed Test', qty:10, recQty:0, unit:'bag', cost:100, amount:1000}]});
        applyPurchaseStock(DB.purchases[0], i=>10, 'wh-shop');
      `);
      const _ld15 = DBget().products.find(p => p.id === 'prd-ld15');
      ok('v1.3.5 landed cost per unit (10@100 + freight 100 = batch cost 110, stock value 1100)',
        _ld15.batches[0].cost === 110 && _ld15.stock === 10, JSON.stringify(_ld15.batches));
      window.eval(`
        DB.products.push({id:'prd-bs15', name:'BatchSel Test', unit:'pcs', cost:100, price:300, stock:10, alertQty:1, active:true, ts:Date.now(),
          batches:[{id:'bt-old15', qty:5, origQty:5, cost:100, date:'2026-01-01', ref:'opening balance', expiry:'2027-01-01', warehouseId:'wh-shop'},
                   {id:'bt-new15', qty:5, origQty:5, cost:200, date:'2026-06-01', ref:'purchase', expiry:'2028-01-01', warehouseId:'wh-shop'}]});
        newDraft();
        draft.items=[{pid:'prd-bs15', name:'BatchSel Test', unit:'pcs', qty:2, rate:300, batchSel:'bt-new15'}];
        draft.method='cash'; draft.tendered=600; draft.date=todayStr();
        saveSale(false);
      `);
      const _bsSale = DBget().sales[0];
      ok('v1.3.5 hand-picked batch honoured on save (cost 200, new batch consumed)',
        _bsSale.items[0].cost === 200 && _bsSale.items[0].batches[0].bid === 'bt-new15',
        JSON.stringify(_bsSale.items[0]));
      window.eval(`
        DB.suppliers.push({id:'sup-rn15', name:'Old Sup Name', phone:'', opening:0, ts:Date.now()});
        DB.purchases.push({id:'pur-rn15', supplier:'Old Sup Name', date:todayStr(), ts:Date.now(), status:'received', goodsTotal:1000, landed:0, total:1000, advance:0, balance:1000, items:[]});
        DB.payments.push({id:'pay-rn15', no:'RCPT-RN15', date:todayStr(), ts:Date.now(), type:'out', kind:'supplier', amount:400, method:'cash', status:'cleared', accountId:'sup-rn15', accountName:'Old Sup Name'});
      `);
      const _balBefore15 = window.supBalance(DBget().suppliers.find(x => x.id === 'sup-rn15'));
      window.eval(`openSupplier('sup-rn15');`);
      doc.getElementById('sup-name').value = 'New Sup Name';
      window.eval(`saveSupplier('sup-rn15');`);
      const _balAfter15 = window.supBalance(DBget().suppliers.find(x => x.id === 'sup-rn15'));
      ok('v1.3.5 supplier rename keeps balance (600 before and after)',
        _balBefore15 === 600 && _balAfter15 === 600, _balBefore15 + ' -> ' + _balAfter15);
      window.eval(`newDraft(); draft.discMode='rs'; draft.discount=150;`);
      ok('v1.3.5 discount clamped to subtotal, negative discount clamped to 0',
        window.draftDisc(100) === 100 && (window.eval('draft.discount=-50;'), window.draftDisc(100) === 0));
      window.eval(`
        DB.products.push({id:'prd-ov15', name:'Oversell Test', unit:'pcs', cost:10, price:20, stock:5, alertQty:1, active:true, ts:Date.now(),
          batches:[{id:'bt-ov15', qty:5, origQty:5, cost:10, date:'2026-01-01', ref:'opening balance', warehouseId:'wh-shop'}]});
        newDraft();
        draft.items=[{pid:'prd-ov15', name:'Oversell Test', unit:'pcs', qty:5, rate:20},{pid:'prd-ov15', name:'Oversell Test', unit:'pcs', qty:5, rate:20}];
        draft.method='cash'; draft.tendered=200; draft.date=todayStr();
        window.__salesBefore15 = DB.sales.length;
        saveSale(false);
      `);
      ok('v1.3.5 duplicate lines cannot oversell (aggregate check)',
        DBget().sales.length === window.__salesBefore15);
      window.eval(`
        DB.customers.push({id:'cus-wi15', name:'Walk-in', phone:'', village:'', opening:0, openingDir:'owed'});
        DB.sales.push({id:'sale-wi15', no:'INV-WI15', date:todayStr(), ts:Date.now(), customerId:'cus-wi15', customerName:'Walk-in', walkin:false, items:[], subtotal:500, discount:0, total:500, paid:0, due:500, cashPaid:0, method:'credit', by:'admin'});
        DB.sales.push({id:'sale-bk15', no:'INV-BK15', date:todayStr(), ts:Date.now(), customerId:null, customerName:'Walk-in', walkin:true, items:[], subtotal:1000, discount:0, total:1000, paid:1000, due:0, cashPaid:0, method:'bank', by:'admin'});
      `);
      ok('v1.3.5 totalUdhaar no double-count for customer named Walk-in',
        window.totalUdhaar() === 500, 'udhaar=' + window.totalUdhaar());
      const _bd15 = window.bandishData();
      ok('v1.3.5 bandish counts bank sale + udhaar bana',
        _bd15.bankSale >= 1000 && _bd15.credSale >= 500, JSON.stringify(_bd15));
      window.eval(`
        DB.customers.push({id:'cus-cc15', name:'Credit B', phone:'', village:'', opening:900, openingDir:'owed', creditLimit:1000});
        DB.sales.push({id:'sale-cc15', no:'INV-CC15', date:todayStr(), ts:Date.now(), customerId:'cus-wi15', customerName:'Walk-in', walkin:false, items:[], subtotal:800, discount:0, total:800, paid:0, due:800, cashPaid:0, method:'credit', by:'admin'});
      `);
      const _cc15 = window.ctr_creditCheck('cus-cc15', 200, 'sale-cc15');
      ok('v1.3.5 credit check exclude-sale only for same customer (after 1100, over)',
        _cc15.after === 1100 && _cc15.over === true, JSON.stringify(_cc15));
      ok('v1.3.5 mobile box CSS: overflow-wrap + control max-width + modal table scroll',
        html.indexOf('.card,.stat,.panel,.modal-b{overflow-wrap:anywhere}') >= 0 &&
        html.indexOf('select,input,textarea{max-width:100%}') >= 0 &&
        html.indexOf('.inv-modal table{display:block') >= 0);

      // settings merge: custom category + shop identity + theme from remote
      window.eval(`
        DB.settings.customCategories = ['B Category'];
        DB.settings.shopName = '';
        const remoteB = JSON.parse(JSON.stringify(DB));
        remoteB.settings.customCategories = ['A Category', 'B Category'];
        remoteB.settings.shopName = 'Remote Shop';
        remoteB.settings.theme = {preset:'teal', primary:'#0f766e', accent:'#a86a12'};
        remoteB.settings.license = {key:'AMPOS-FAKE-KEY', type:'lifetime', activatedAt:1, expiresAt:null, status:'active', lastCheck:1};
        mergeSheetDB(remoteB, Date.now());
      `);
      ok('AUDIT settings merge unions customCategories', DBget().settings.customCategories.indexOf('A Category') >= 0 && DBget().settings.customCategories.indexOf('B Category') >= 0);
      ok('AUDIT settings merge takes remote shopName when local empty', DBget().settings.shopName === 'Remote Shop');
      ok('AUDIT settings merge takes remote theme when local is default', DBget().settings.theme && DBget().settings.theme.preset === 'teal');
      ok('AUDIT settings merge never touches license', DBget().settings.license.key === AUD_LIC);

      // sheetCfg reads DB only, never the DOM
      window.go('settings');
      await wait(600);
      window.eval(`DB.settings.syncMode = 'central'; DB.settings.sheetSync = true; DB.settings.sheetUrl = '';`);
      doc.getElementById('s-syncmode').value = 'custom';
      window.syncModeChanged();
      doc.getElementById('s-sheeturl').value = 'https://evil.example/exec';
      const cfgAudit = window.sheetCfg();
      ok('AUDIT sheetCfg ignores unsaved DOM inputs', cfgAudit.mode === 'central' && cfgAudit.on === true && cfgAudit.url.indexOf('script.google.com') >= 0, JSON.stringify(cfgAudit));

      // dashboard: div balance + split cash + recent today
      resetDB(); await loginAdmin(); await goDashA();
      window.eval(`
        DB.sales.push({id:'sale-dash-old', no:'INV-OLD-1', date:todayStr(new Date(Date.now()-86400000)), ts:Date.now()-86400000, customerId:'', customerName:'Walk-in', walkin:true, items:[], subtotal:9000, discount:0, total:9000, paid:9000, due:0, cashPaid:9000, method:'cash', by:'admin'});
        DB.sales.push({id:'sale-dash-split', no:'INV-SPLIT-1', date:todayStr(), ts:Date.now(), customerId:'', customerName:'Walk-in', walkin:true, items:[], subtotal:10000, discount:0, total:10000, paid:10000, due:0, cashPaid:4000, method:'split', by:'admin'});
        DB.sales.push({id:'sale-dash-cash', no:'INV-CASH-1', date:todayStr(), ts:Date.now(), customerId:'', customerName:'Walk-in', walkin:true, items:[], subtotal:1000, discount:0, total:1000, paid:1000, due:0, cashPaid:1000, method:'cash', by:'admin'});
      `);
      const dashHtml = window.vDashboard();
      const opens = (dashHtml.match(/<div[\s>]/g) || []).length;
      const closes = (dashHtml.match(/<\/div>/g) || []).length;
      ok('AUDIT dashboard div tags balanced', opens === closes, 'opens=' + opens + ' closes=' + closes);
      ok("AUDIT Today's Cash Sale counts split at cash portion only", /Today's Cash Sale[\s\S]{0,300}Rs 5,000/.test(dashHtml));
      ok('AUDIT Recent Sales Today shows only today', dashHtml.indexOf('INV-SPLIT-1') >= 0 && dashHtml.indexOf('INV-CASH-1') >= 0 && dashHtml.indexOf('INV-OLD-1') < 0);

      // purchase advance method: bank advance does not touch cash
      resetDB(); await loginAdmin();
      window.eval(`DB.settings.openingCash = 0;`);
      const cash0 = window.cashInHand();
      window.eval(`
        DB.purchases.push({id:'pur-adv-bank', supplier:'Adv Bank Sup', date:todayStr(), ts:Date.now(), items:[], goodsTotal:5000, freight:0, labour:0, otherCost:0, landed:0, total:5000, advance:5000, advMethod:'bank', balance:0, status:'ordered'});
        DB.purchases.push({id:'pur-adv-cash', supplier:'Adv Cash Sup', date:todayStr(), ts:Date.now(), items:[], goodsTotal:3000, freight:0, labour:0, otherCost:0, landed:0, total:3000, advance:3000, advMethod:'cash', balance:0, status:'ordered'});
        DB.purchases.push({id:'pur-adv-legacy', supplier:'Adv Legacy Sup', date:todayStr(), ts:Date.now(), items:[], goodsTotal:2000, freight:0, labour:0, otherCost:0, landed:0, total:2000, advance:2000, balance:0, status:'ordered'});
        migrateDB();
      `);
      ok('AUDIT bank advance does not reduce Cash in Hand; cash + legacy do', window.cashInHand() === cash0 - 3000 - 2000, 'got ' + window.cashInHand() + ' base=' + cash0);
      ok('AUDIT migrateDB defaults old purchases to cash advance', DBget().purchases.find(p => p.id === 'pur-adv-legacy').advMethod === 'cash');
      window.openPurchase();
      await wait(100);
      const advSel = doc.getElementById('po-advmethod');
      ok('AUDIT purchase form has advance method field (default cash)', !!advSel && advSel.value === 'cash');
      window.closeModal();

      // M-M1 (owner decision 9 Dec 2026): stale-sale repair puts the gap in DISCOUNT, never in udhaar
      resetDB(); await loginAdmin();
      window.eval(`
        DB.sales.push({id:'sale-stale-1', no:'INV-20261019-0001', date:todayStr(), ts:Date.now(), customerId:'', customerName:'Manzar Jarola', walkin:true, items:[{pid:'p1', name:'X', qty:2, rate:2570, amount:525}], subtotal:5155, discount:105, total:4805, paid:4805, due:0, cashPaid:4805, method:'cash', by:'admin'});
        DB.settings.staleSaleTotalsRepaired = undefined;
        migrateDB();
      `);
      const stale1 = DBget().sales.find(s => s.id === 'sale-stale-1');
      ok('M-M1 repair keeps total/paid/due unchanged', stale1.total === 4805 && stale1.paid === 4805 && stale1.due === 0, 'total=' + stale1.total + ' paid=' + stale1.paid + ' due=' + stale1.due);
      ok('M-M1 repair puts the gap in discount (105 -> 335)', stale1.discount === 335 && stale1.subtotal === 5140, 'discount=' + stale1.discount + ' subtotal=' + stale1.subtotal);
      ok('M-M1 repair keeps total = subtotal - discount', stale1.total === stale1.subtotal - stale1.discount);

      // seedDB deleted array + wipe preserves tombstones + wipe log persists
      ok('AUDIT seedDB includes deleted array', Array.isArray(window.eval('seedDB().deleted')));
      resetDB(); await loginAdmin();
      window.eval(`DB.deleted.push({id:'tomb-audit', ts:Date.now()}); DB.sales.push({id:'sale-wipe', no:'INV-WIPE-1', date:todayStr(), ts:Date.now(), customerId:'', customerName:'Walk-in', walkin:true, items:[], subtotal:100, discount:0, total:100, paid:100, due:0, cashPaid:100, method:'cash', by:'admin'});`);
      window.wipeAll();
      await wait(300);
      doc.getElementById('wipe-confirm').value = 'DELETE';
      doc.getElementById('wipe-pin').value = '1234';
      window.doWipeAll();
      await wait(2500);
      ok('AUDIT wipe preserves tombstones', DBget().deleted.some(d => d.id === 'tomb-audit'));
      ok('AUDIT wipe log persists (log before saveDB)', DBget().logs[0] && DBget().logs[0].action === 'All data wiped', DBget().logs[0] && DBget().logs[0].action);
      ok('AUDIT wipe clears sales', DBget().sales.length === 0);

      // failed-login log persists
      resetDB(); await loginAdmin();
      let loginSaves = 0;
      const realSaveLogin = window.saveDB;
      window.saveDB = function () { loginSaves++; return realSaveLogin.apply(this, arguments); };
      doc.getElementById('login-user').value = 'admin';
      doc.getElementById('login-pass').value = 'wrongpass';
      loginSaves = 0;
      window.doLogin();
      await wait(200);
      ok('AUDIT failed login persists its log entry', loginSaves >= 1 && DBget().logs.some(l => l.action === 'Login failed'), 'saves=' + loginSaves);
      window.saveDB = realSaveLogin;

      // print log persists (ac_printPL)
      resetDB(); await loginAdmin();
      let printSaves = 0;
      const realSavePrint = window.saveDB;
      window.saveDB = function () { printSaves++; return realSavePrint.apply(this, arguments); };
      printSaves = 0;
      window.ac_printPL();
      await wait(100);
      ok('AUDIT print log persists via saveDB', printSaves >= 1 && DBget().logs[0] && DBget().logs[0].action === 'P&L printed', 'saves=' + printSaves);
      window.saveDB = realSavePrint;

      // ux_driveBackup logs before saving
      resetDB(); await loginAdmin();
      let logAtSave = null;
      const realSaveDrive = window.saveDB;
      window.saveDB = function () { const l0 = DBget().logs[0]; logAtSave = l0 ? l0.action : null; return realSaveDrive.apply(this, arguments); };
      window.eval(`DB.settings.driveFolderPath = '/fake/Drive';`);
      logAtSave = null;
      await window.ux_driveBackup(false);
      ok('AUDIT drive backup logs before saving', logAtSave === 'Drive backup downloaded', 'logAtSave=' + logAtSave);
      window.saveDB = realSaveDrive;

      // guide articles
      const startArt = window.eval('UX_ARTICLES.find(a => a.id === "start")');
      ok('AUDIT guide start article has no Admin PIN', JSON.stringify(startArt).indexOf('PIN') < 0 && JSON.stringify(startArt).indexOf('password') >= 0);
      const profitArt = window.eval('UX_ARTICLES.find(a => a.id === "profit")');
      ok('AUDIT guide profit article says FEFO not FIFO', JSON.stringify(profitArt).indexOf('FEFO') >= 0 && JSON.stringify(profitArt).indexOf('FIFO') < 0);

      // demo seed: lowercase company categories + split sales fully paid
      resetDB(); await loginAdmin();
      ok('AUDIT demo load succeeds', window.ux_loadDemoData() === true);
      const demoCmps = DBget().companies.filter(c => c.demo);
      ok('AUDIT demo companies use lowercase categories', demoCmps.length === 6 && demoCmps.every(c => ['fertilizer', 'pesticide', 'seed', 'other'].indexOf(c.category) >= 0), demoCmps.map(c => c.category).join(','));
      const demoSplit = DBget().sales.filter(s => s.demo && s.method === 'split');
      ok('AUDIT demo split sales fully paid (due 0)', demoSplit.length > 0 && demoSplit.every(s => s.due === 0 && s.paid === s.total), 'split=' + demoSplit.length);
      window.ux_wipeDemoData();
    }
  } catch (e) { ok('AUDIT section threw: ' + (e && e.message || e), false); }

  // ---- v1.3.1 H: owner-approved features (batch preview, reminders, daily backup, product merge) ----
  try {
    const dOff = off => { const t = window.eval('todayStr()'); const d = new Date(t + 'T00:00:00'); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

    // --- batch preview (KAALI case: old batch vs new batch, same expiry -> old sells first at 2500) ---
    resetDB(); await loginAdmin();
    window.eval(`DB.products.push({id:'prd-kaali10', name:'KAALI (HUMIC ACID 13.50%) 10 LTR', manufacturer:'Agri Friend International', unit:'litre', price:800, cost:0, stock:9, active:true, ts:Date.now(), batches:[
      {id:'bt-k10-old', batchNo:'AF/2026-02', qty:5, cost:2500, mfg:'2026-08-01', expiry:'2028-08-01', date:'2026-10-28', ref:'purchase Agri Friend International (1)'},
      {id:'bt-k10-new', batchNo:'AF/2025-03', qty:4, cost:750, mfg:'2026-08-01', expiry:'2028-08-01', date:'2026-12-01', ref:'purchase Agri Friend International (2)'}
    ]});`);
    const prev1 = window.eval(`draftBatchPreview({pid:'prd-kaali10', qty:1, batchSel:''})`);
    ok('H preview KAALI qty 1 shows old batch AF/2026-02 @ 2500 (not the new batch)', prev1.indexOf('AF/2026-02') >= 0 && prev1.indexOf('AF/2025-03') < 0, prev1);
    const prev6 = window.eval(`draftBatchPreview({pid:'prd-kaali10', qty:6, batchSel:''})`);
    ok('H preview KAALI qty 6 spans both batches (5 @ 2500 + 1 @ 750)', prev6.indexOf('AF/2026-02') >= 0 && prev6.indexOf('AF/2025-03') >= 0, prev6);
    const prevPick = window.eval(`draftBatchPreview({pid:'prd-kaali10', qty:2, batchSel:'bt-k10-new'})`);
    ok('H preview hand-picked batch shows the picked batch only', prevPick.indexOf('AF/2025-03') >= 0 && prevPick.indexOf('AF/2026-02') < 0, prevPick);
    const stockAfter = window.eval(`DB.products.find(p=>p.id==='prd-kaali10').stock`);
    const batchQtyAfter = window.eval(`DB.products.find(p=>p.id==='prd-kaali10').batches.map(b=>b.qty).join(',')`);
    ok('H preview never mutates stock (9 units, batches 5,4 intact)', stockAfter === 9 && batchQtyAfter === '5,4', 'stock=' + stockAfter + ' batches=' + batchQtyAfter);
    const consumeSame = window.eval(`(function(){ const c=JSON.parse(JSON.stringify(DB.products.find(p=>p.id==='prd-kaali10'))); return wh_consumeFEFO(c, 1, '').map(u=>u.bid+':'+u.qty).join(','); })()`);
    ok('H preview matches wh_consumeFEFO exactly (same bid+qty)', consumeSame === 'bt-k10-old:1', consumeSame);

    // --- udhaar reminders: overdue only, correct amounts/days, never auto-send ---
    resetDB(); await loginAdmin();
    window.eval(`DB.customers.push(
      {id:'c-a', name:'Overdue Wada', phone:'03010000001', village:'Chak 173', promiseDate:'${dOff(-1)}', ts:Date.now()},
      {id:'c-b', name:'Wada Kal', phone:'03010000002', village:'Chak 173', promiseDate:'${dOff(1)}', ts:Date.now()},
      {id:'c-c', name:'Recent Udhaar', phone:'03010000003', village:'Chak 173', promiseDate:'', ts:Date.now()},
      {id:'c-d', name:'Purana Udhaar', phone:'03010000004', village:'Chak 173', promiseDate:'', ts:Date.now()}
    );
    DB.sales.push(
      {id:'s-a', no:'INV-T1', customerId:'c-a', customerName:'Overdue Wada', date:'${dOff(-1)}', method:'credit', total:5000, paid:0, due:5000, items:[], ts:Date.now()},
      {id:'s-b', no:'INV-T2', customerId:'c-b', customerName:'Wada Kal', date:'${dOff(0)}', method:'credit', total:2000, paid:0, due:2000, items:[], ts:Date.now()},
      {id:'s-c', no:'INV-T3', customerId:'c-c', customerName:'Recent Udhaar', date:'${dOff(0)}', method:'credit', total:3000, paid:0, due:3000, items:[], ts:Date.now()},
      {id:'s-d', no:'INV-T4', customerId:'c-d', customerName:'Purana Udhaar', date:'${dOff(-40)}', method:'credit', total:4000, paid:0, due:4000, items:[], ts:Date.now()}
    );`);
    const rem = window.eval('remindersList()');
    ok('H reminders lists only overdue parties (wada guzra + 40-din purani sale)', rem.length === 2 && rem.some(r => r.id === 'c-a') && rem.some(r => r.id === 'c-d') && !rem.some(r => r.id === 'c-b') && !rem.some(r => r.id === 'c-c'), 'ids=' + rem.map(r => r.id).join(','));
    const remA = rem.find(r => r.id === 'c-a');
    ok('H reminder amount + days correct for overdue wada (5000, 1 din)', remA && remA.amount === 5000 && remA.days === 1, remA ? remA.amount + '/' + remA.days : 'missing');
    const remD = rem.find(r => r.id === 'c-d');
    ok('H reminder days correct for 40-day-old unpaid sale', remD && remD.days === 40, remD ? String(remD.days) : 'missing');
    let waCalls = 0; const realWa = window.waOpen;
    window.waOpen = function () { waCalls++; };
    window.eval('remindersList(); remindersHintHtml();');
    ok('H reminders digest never sends anything (no waOpen call)', waCalls === 0, 'waCalls=' + waCalls);
    window.waOpen = realWa;
    const hint = window.eval('remindersHintHtml()');
    ok('H dashboard hint shows pending reminder count only', hint.indexOf('2') >= 0 && hint.indexOf('parties') >= 0, hint.slice(0, 80));
    let waText = '';
    window.waOpen = function (ph, txt) { waText = txt || ''; };
    window.eval(`ctr_waPromise('c-a')`);
    window.waOpen = realWa;
    ok('H reminder WhatsApp message is prefilled (name + balance)', waText.indexOf('Overdue Wada') >= 0 && waText.indexOf('5,000') >= 0, waText.slice(0, 100));

    // --- daily auto-backup: web = reminder once/day, desktop = silent write once/day ---
    resetDB(); await loginAdmin();
    window.eval(`DB.settings.lastAutoBackupAt=null; DB.settings.lastAutoBackupReminderAt=null;`);
    window.eval('maybeDailyBackup()');
    const remAt1 = window.eval('DB.settings.lastAutoBackupReminderAt');
    const autoAtWeb = window.eval('DB.settings.lastAutoBackupAt');
    ok('H daily backup on web sets a reminder, never a forced backup', !!remAt1 && !autoAtWeb, 'reminderAt=' + remAt1);
    await wait(100);
    window.eval('maybeDailyBackup()');
    const remAt2 = window.eval('DB.settings.lastAutoBackupReminderAt');
    ok('H daily backup web reminder fires at most once per day', remAt1 === remAt2, 'first=' + remAt1 + ' second=' + remAt2);
    // desktop path: stub the Tauri bridge write (sets lastBackupAt after the real write)
    window.eval(`window.__TAURI__={}; tauriBackupNow=function(fname,auto){ DB.settings.lastBackupAt=Date.now(); }; DB.settings.lastAutoBackupAt=${Date.now() - 86400000 * 2}; DB.settings.lastAutoBackupReminderAt=null;`);
    window.eval('maybeDailyBackup()');
    await wait(1800);
    const autoAtDesk = window.eval('DB.settings.lastAutoBackupAt');
    ok('H daily backup on desktop records lastAutoBackupAt after the write', !!autoAtDesk && (Date.now() - autoAtDesk) < 60000, 'autoAt=' + autoAtDesk);
    window.eval('maybeDailyBackup()');
    await wait(300);
    const autoAtDesk2 = window.eval('DB.settings.lastAutoBackupAt');
    ok('H daily backup on desktop runs at most once per day', autoAtDesk === autoAtDesk2, 'first=' + autoAtDesk + ' second=' + autoAtDesk2);
    window.eval(`delete window.__TAURI__; tauriBackupNow=undefined;`);

    // --- product merge: SHURTA + KAALI 4L -> "Humic Acid 4 Ltr", 10L untouched ---
    resetDB(); await loginAdmin();
    window.eval(`DB.products.push(
      {id:'prd-shurta', name:'SHURTA 13.50% Humic Acid 4Ltr', manufacturer:'Dolphin Crop Science', unit:'litre', price:600, cost:460, stock:8, active:true, ts:Date.now(), batches:[{id:'bt-sh', batchNo:'SH/01', qty:8, cost:460, mfg:'2026-01-01', expiry:'2028-01-01', date:'2026-09-01', ref:'purchase Dolphin Crop Science (1)'}]},
      {id:'prd-kaali4', name:'KAALI (HUMIC ACID 13.50%) 4 LTR', manufacturer:'Agri Friend International', unit:'litre', price:900, cost:820, stock:3, active:true, ts:Date.now(), batches:[{id:'bt-k4', batchNo:'AF/2025-03', qty:3, cost:820, mfg:'2026-02-01', expiry:'2028-02-01', date:'2026-10-01', ref:'purchase Agri Friend International (2)'}]},
      {id:'prd-kaali10', name:'KAALI (HUMIC ACID 13.50%) 10 LTR', manufacturer:'Agri Friend International', unit:'litre', price:2500, cost:0, stock:9, active:true, ts:Date.now(), batches:[
        {id:'bt-k10a', batchNo:'AF/2026-02', qty:5, cost:2500, mfg:'2026-08-01', expiry:'2028-08-01', date:'2026-10-28', ref:'purchase Agri Friend International (3)'},
        {id:'bt-k10b', batchNo:'AF/2025-03', qty:4, cost:750, mfg:'2026-08-01', expiry:'2028-08-01', date:'2026-12-01', ref:'purchase Agri Friend International (4)'}
      ]},
      {id:'prd-sona', name:'SONA UREA 50KG', manufacturer:'FFC', unit:'bag', price:4000, cost:3800, stock:2, active:true, ts:Date.now(), batches:[{id:'bt-sona', batchNo:'S1', qty:2, cost:3800, date:'${dOff(0)}', ref:'opening'}]},
      {id:'prd-lambda', name:'LAMBDA 250ML', manufacturer:'Test', unit:'bottle', price:500, cost:400, stock:2, active:true, ts:Date.now(), batches:[{id:'bt-lam', batchNo:'L1', qty:2, cost:400, date:'${dOff(0)}', ref:'opening'}]}
    );
    DB.sales.push({id:'s-m1', no:'INV-M1', customerId:'', customerName:'Walk-in', date:'${dOff(0)}', method:'cash', total:600, paid:600, due:0, items:[{pid:'prd-shurta', name:'SHURTA 13.50% Humic Acid 4Ltr', qty:1, rate:600, amount:600}], ts:Date.now()});
    DB.purchases.push({id:'po-m1', supplier:'Agri Friend International', date:'${dOff(0)}', status:'received', items:[{pid:'prd-shurta', name:'SHURTA 13.50% Humic Acid 4Ltr', qty:3, cost:460, recQty:3, unit:'litre'}], ts:Date.now()});
    DB.holds.push({id:'h-m1', customerId:'', customerName:'Walk-in', status:'active', date:'${dOff(0)}', items:[{pid:'prd-shurta', name:'SHURTA 13.50% Humic Acid 4Ltr', qty:1, rate:600}], ts:Date.now()});`);
    const mergeRes = window.eval(`mergeProducts('prd-shurta','prd-kaali4','Humic Acid 4 Ltr')`);
    ok('H merge SHURTA+KAALI 4L succeeds', mergeRes && mergeRes.ok === true, JSON.stringify(mergeRes && {ok: mergeRes.ok, moved: mergeRes.moved}));
    const merged = window.eval(`DB.products.find(p=>p.id==='prd-kaali4')`);
    ok('H merged product named "Humic Acid 4 Ltr" with stock 11', merged && merged.name === 'Humic Acid 4 Ltr' && merged.stock === 11, merged ? merged.name + '/' + merged.stock : 'missing');
    const mergedCosts = merged ? merged.batches.map(b => b.qty + '@' + b.cost).sort().join(',') : '';
    ok('H merged batches keep their own costs (8 @ 460 + 3 @ 820, never averaged)', mergedCosts === '3@820,8@460', mergedCosts);
    ok('H merged aliases hold both old names', merged && merged.aliases && merged.aliases.indexOf('SHURTA 13.50% Humic Acid 4Ltr') >= 0 && merged.aliases.indexOf('KAALI (HUMIC ACID 13.50%) 4 LTR') >= 0, merged ? merged.aliases.join(' | ') : 'missing');
    ok('H source product removed + tombstoned', !window.eval(`DB.products.find(p=>p.id==='prd-shurta')`) && window.eval(`DB.deleted.some(d=>d.id==='prd-shurta')`), 'deleted=' + JSON.stringify(DBget().deleted.map(d => d.id)));
    ok('H merge re-points sale + purchase + hold to target', window.eval(`DB.sales.find(s=>s.id==='s-m1').items[0].pid==='prd-kaali4'`) && window.eval(`DB.purchases.find(o=>o.id==='po-m1').items[0].pid==='prd-kaali4' && DB.purchases.find(o=>o.id==='po-m1').items[0].name==='Humic Acid 4 Ltr'`) && window.eval(`DB.holds.find(h=>h.id==='h-m1').items[0].pid==='prd-kaali4'`));
    ok('H merge finds the merged product by old alias "Kaali"', !!window.eval(`findP('KAALI (HUMIC ACID 13.50%) 4 LTR')`) && window.eval(`findP('KAALI (HUMIC ACID 13.50%) 4 LTR').id`) === 'prd-kaali4');
    const tenL = window.eval(`DB.products.find(p=>p.id==='prd-kaali10')`);
    ok('H merge leaves the 10 LTR product untouched (stock 9, batches 5 @ 2500 + 4 @ 750)', tenL && tenL.stock === 9 && tenL.batches.length === 2 && tenL.batches.map(b => b.qty + '@' + b.cost).sort().join(',') === '4@750,5@2500', tenL ? tenL.stock + '/' + tenL.batches.map(b => b.qty + '@' + b.cost).join(',') : 'missing');
    // unit-mismatch needs a real mismatch: make a kg product and try merging into the litre target
    window.eval(`DB.products.push({id:'prd-kg', name:'TEST KG PRODUCT', manufacturer:'X', unit:'kg', price:10, cost:10, stock:1, active:true, ts:Date.now(), batches:[{id:'bt-kg', batchNo:'K1', qty:1, cost:10, date:'${dOff(0)}', ref:'opening'}]});`);
    const unitBlock2 = window.eval(`mergeProducts('prd-kg','prd-kaali4','')`);
    ok('H merge blocked when units differ (kg vs litre)', unitBlock2 && unitBlock2.ok === false, JSON.stringify(unitBlock2));
    ok('H merge blocked when source equals target', window.eval(`mergeProducts('prd-kaali4','prd-kaali4','')`).ok === false);
    ok('H productSimilar: LAMBDA 250ML vs 500ML are different products (no warn)', window.eval(`productSimilar('LAMBDA 250ML','LAMBDA 500ML')`) === false);
    ok('H productSimilar: same name different case warns', window.eval(`productSimilar('SONA UREA','sona urea')`) === true);
    ok('H findSimilarProduct finds near-identical names', !!window.eval(`findSimilarProduct('sona urea')`));
    ok('H findSimilarProduct does NOT fire for different pack sizes', !window.eval(`findSimilarProduct('LAMBDA 500ML')`) || window.eval(`findSimilarProduct('LAMBDA 500ML')`) === null);
    // inventory toolbar offers the merge tool to admins
    window.eval(`go('inventory')`);
    await wait(200);
    ok('H inventory view shows the Merge Products button (admin)', doc.body.innerHTML.indexOf('Merge Products') >= 0);
  } catch (e) { ok('H section threw: ' + (e && e.message || e), false); }

  // ================= SEARCH — har list par search bar (owner rule 9 Dec 2026) =================
  try {
    const T = () => window.eval('todayStr()');
    const bodyHtml = () => doc.getElementById('view-body').innerHTML;
    const typeSearch = async (id, handler, val) => {
      const inp = doc.getElementById(id);
      if (!inp) return false;
      inp.value = val;
      window.eval(handler + '(document.getElementById("' + id + '"))');
      await wait(80);
      return true;
    };

    // ---- 1. Purchases: supplier / invoice / product ----
    resetDB(); await loginAdmin();
    window.eval(`
      DB.purchases.push({id:'pur-s1', supplier:'Razaq Seeds', invoiceRef:'CH-101', date:'${T()}', ts:Date.now(), total:5000, advance:0, balance:5000, status:'ordered', items:[{name:'Sona Urea', qty:10, unit:'bag', cost:400}]});
      DB.purchases.push({id:'pur-s2', supplier:'Sultani Traders', invoiceRef:'CH-202', date:'${T()}', ts:Date.now(), total:8000, advance:0, balance:8000, status:'ordered', items:[{name:'Sona DAP', qty:5, unit:'bag', cost:1500}]});
    `);
    window.go('purchases'); await wait(300);
    ok('SEARCH purchases box exists', !!doc.getElementById('pur-search'));
    await typeSearch('pur-search', 'purSearch', 'razaq');
    ok('SEARCH purchases filters by supplier', bodyHtml().indexOf('Razaq Seeds') >= 0 && bodyHtml().indexOf('Sultani Traders') < 0);
    await typeSearch('pur-search', 'purSearch', 'CH-202');
    ok('SEARCH purchases filters by invoice ref', bodyHtml().indexOf('Sultani Traders') >= 0 && bodyHtml().indexOf('Razaq Seeds') < 0);
    await typeSearch('pur-search', 'purSearch', 'sona dap');
    ok('SEARCH purchases filters by product name', bodyHtml().indexOf('Sultani Traders') >= 0 && bodyHtml().indexOf('Razaq Seeds') < 0);
    await typeSearch('pur-search', 'purSearch', '');
    ok('SEARCH purchases clearing restores full list', bodyHtml().indexOf('Razaq Seeds') >= 0 && bodyHtml().indexOf('Sultani Traders') >= 0);

    // ---- 2. Price List modal: product name (+ alias) ----
    resetDB(); await loginAdmin();
    window.eval(`
      DB.products.push({id:'prd-s1', name:'TEST UREA', manufacturer:'FFC', category:'Fertilizer', unit:'bag', price:4000, cost:3500, stock:10, active:true, alertQty:5, ts:Date.now(), batches:[], aliases:['TEST KAALI']});
      DB.products.push({id:'prd-s2', name:'TEST DAP', manufacturer:'FFC', category:'Fertilizer', unit:'bag', price:7000, cost:6500, stock:8, active:true, alertQty:5, ts:Date.now(), batches:[]});
    `);
    window.eval('priceListModal()'); await wait(100);
    const modalHtml = () => doc.getElementById('modal-root').innerHTML;
    ok('SEARCH price list box exists', !!doc.getElementById('pl-search'));
    await typeSearch('pl-search', 'plSearch', 'urea');
    ok('SEARCH price list filters by product', modalHtml().indexOf('TEST UREA') >= 0 && modalHtml().indexOf('TEST DAP') < 0);
    await typeSearch('pl-search', 'plSearch', 'kaali');
    ok('SEARCH price list finds product by alias', modalHtml().indexOf('TEST UREA') >= 0 && modalHtml().indexOf('TEST DAP') < 0);
    await typeSearch('pl-search', 'plSearch', '');
    ok('SEARCH price list clearing restores full list', modalHtml().indexOf('TEST UREA') >= 0 && modalHtml().indexOf('TEST DAP') >= 0);
    window.eval('closeModal()');

    // ---- 3. Activity Log: log text ----
    resetDB(); await loginAdmin();
    window.eval(`
      DB.logs.push({ts:Date.now(), user:'admin', action:'Sale banayi', ref:'INV-9001'});
      DB.logs.push({ts:Date.now(), user:'admin', action:'Payment li', ref:'RCPT-55'});
    `);
    window.go('logs'); await wait(300);
    ok('SEARCH logs box exists', !!doc.getElementById('log-search'));
    await typeSearch('log-search', 'logSearch', 'payment');
    ok('SEARCH logs filters by action text', bodyHtml().indexOf('Payment li') >= 0 && bodyHtml().indexOf('Sale banayi') < 0);
    await typeSearch('log-search', 'logSearch', '');
    ok('SEARCH logs clearing restores full list', bodyHtml().indexOf('Payment li') >= 0 && bodyHtml().indexOf('Sale banayi') >= 0);

    // ---- 4. Holds: customer / phone / item ----
    resetDB(); await loginAdmin();
    window.eval(`
      DB.holds.push({id:'h-s1', customerName:'Sajjad Bhati', walkinPhone:'03001234567', date:'${T()}', ts:Date.now(), status:'active', advance:1500, total:4230, notes:'', items:[{pid:'p1', name:'Sona Urea', qty:2, unit:'bag', rate:2000}]});
      DB.holds.push({id:'h-s2', customerName:'Khalid Baloch', walkinPhone:'', date:'${T()}', ts:Date.now(), status:'active', advance:0, total:3000, notes:'', items:[{pid:'p2', name:'Sona DAP', qty:1, unit:'bag', rate:3000}]});
    `);
    window.go('holds'); await wait(300);
    ok('SEARCH holds box exists', !!doc.getElementById('hold-search'));
    await typeSearch('hold-search', 'holdSearch', 'sajjad');
    ok('SEARCH holds filters by customer', bodyHtml().indexOf('Sajjad Bhati') >= 0 && bodyHtml().indexOf('Khalid Baloch') < 0);
    await typeSearch('hold-search', 'holdSearch', 'sona dap');
    ok('SEARCH holds filters by item', bodyHtml().indexOf('Khalid Baloch') >= 0 && bodyHtml().indexOf('Sajjad Bhati') < 0);
    await typeSearch('hold-search', 'holdSearch', '');
    ok('SEARCH holds clearing restores full list', bodyHtml().indexOf('Sajjad Bhati') >= 0 && bodyHtml().indexOf('Khalid Baloch') >= 0);

    // ---- 5. Stock In/Out Audit: product (summary table) ----
    resetDB(); await loginAdmin();
    window.eval(`
      DB.products.push({id:'prd-a1', name:'AUDIT UREA', manufacturer:'FFC', category:'Fertilizer', unit:'bag', price:4000, cost:3500, stock:10, active:true, alertQty:5, ts:Date.now(), batches:[]});
      DB.products.push({id:'prd-a2', name:'AUDIT DAP', manufacturer:'FFC', category:'Fertilizer', unit:'bag', price:7000, cost:6500, stock:8, active:true, alertQty:5, ts:Date.now(), batches:[]});
    `);
    const auditHtml = () => window.eval('vStockAudit()');
    ok('SEARCH audit box exists', auditHtml().indexOf('audit-search') >= 0);
    window.eval('auditQ="urea";');
    ok('SEARCH audit filters summary by product', auditHtml().indexOf('AUDIT UREA') >= 0 && auditHtml().indexOf('AUDIT DAP') < 0);
    window.eval('auditQ="";');
    ok('SEARCH audit clearing restores full list', auditHtml().indexOf('AUDIT UREA') >= 0 && auditHtml().indexOf('AUDIT DAP') >= 0);
    window.go('reports'); await wait(300);
    ok('SEARCH audit handler works from reports view', await typeSearch('audit-search', 'auditSearch', 'dap') && window.eval('auditQ') === 'dap' && !!doc.getElementById('audit-search'));
    window.eval('auditQ=""; render();'); await wait(80);

    // ---- 6. Priority Stock (warehouse tab) ----
    resetDB(); await loginAdmin();
    window.eval(`
      DB.products.push({id:'prd-p1', name:'PRI UREA', manufacturer:'FFC', category:'Fertilizer', unit:'bag', price:4000, cost:3500, stock:10, active:true, alertQty:5, priority:'high', ts:Date.now(), batches:[]});
      DB.products.push({id:'prd-p2', name:'PRI DAP', manufacturer:'FFC', category:'Fertilizer', unit:'bag', price:7000, cost:6500, stock:8, active:true, alertQty:5, priority:'low', ts:Date.now(), batches:[]});
      wh_tab='priority';
    `);
    window.go('warehouse'); await wait(300);
    ok('SEARCH priority box exists', !!doc.getElementById('wh-pri-search'));
    await typeSearch('wh-pri-search', 'wh_priSearch', 'urea');
    ok('SEARCH priority filters by product', bodyHtml().indexOf('PRI UREA') >= 0 && bodyHtml().indexOf('PRI DAP') < 0);
    await typeSearch('wh-pri-search', 'wh_priSearch', '');
    ok('SEARCH priority clearing restores full list', bodyHtml().indexOf('PRI UREA') >= 0 && bodyHtml().indexOf('PRI DAP') >= 0);

    // ---- 7. Minimum Stock Query (warehouse tab, threshold input kept) ----
    resetDB(); await loginAdmin();
    window.eval(`
      DB.products.push({id:'prd-m1', name:'MIN UREA', manufacturer:'FFC', category:'Fertilizer', unit:'bag', price:4000, cost:3500, stock:5, active:true, alertQty:5, ts:Date.now(), batches:[]});
      DB.products.push({id:'prd-m2', name:'MIN DAP', manufacturer:'FFC', category:'Fertilizer', unit:'bag', price:7000, cost:6500, stock:8, active:true, alertQty:5, ts:Date.now(), batches:[]});
      wh_tab='minstock';
    `);
    window.go('warehouse'); await wait(300);
    ok('SEARCH min-stock box exists + threshold input kept', !!doc.getElementById('wh-min-search') && !!doc.getElementById('wh-min-input'));
    await typeSearch('wh-min-search', 'wh_minSearch', 'dap');
    ok('SEARCH min-stock filters by product', bodyHtml().indexOf('MIN DAP') >= 0 && bodyHtml().indexOf('MIN UREA') < 0);
    await typeSearch('wh-min-search', 'wh_minSearch', '');
    ok('SEARCH min-stock clearing restores full list', bodyHtml().indexOf('MIN DAP') >= 0 && bodyHtml().indexOf('MIN UREA') >= 0);

    // ---- 8. Company-wise Stock Register (warehouse tab) ----
    resetDB(); await loginAdmin();
    window.eval(`
      DB.products.push({id:'prd-r1', name:'REG UREA', manufacturer:'FFC', category:'Fertilizer', unit:'bag', price:4000, cost:3500, stock:10, active:true, alertQty:5, ts:Date.now(), batches:[{id:'bt-r1', batchNo:'B1', qty:10, cost:3500, date:'${T()}', expiry:'2028-08-01', ref:'purchase FFC'}]});
      DB.products.push({id:'prd-r2', name:'REG DAP', manufacturer:'Engro', category:'Fertilizer', unit:'bag', price:7000, cost:6500, stock:8, active:true, alertQty:5, ts:Date.now(), batches:[{id:'bt-r2', batchNo:'B2', qty:8, cost:6500, date:'${T()}', expiry:'2028-08-01', ref:'purchase Engro'}]});
      wh_tab='reports';
    `);
    window.go('warehouse'); await wait(300);
    ok('SEARCH register box exists', !!doc.getElementById('wh-reg-search'));
    await typeSearch('wh-reg-search', 'wh_regSearch', 'engro');
    ok('SEARCH register filters by company', bodyHtml().indexOf('Engro') >= 0 && bodyHtml().indexOf('FFC') < 0);
    await typeSearch('wh-reg-search', 'wh_regSearch', 'reg urea');
    ok('SEARCH register filters by product (register + expiry)', bodyHtml().indexOf('REG UREA') >= 0 && bodyHtml().indexOf('REG DAP') < 0);
    await typeSearch('wh-reg-search', 'wh_regSearch', '');
    ok('SEARCH register clearing restores full list', bodyHtml().indexOf('REG UREA') >= 0 && bodyHtml().indexOf('REG DAP') >= 0);

    // ---- 9. Cash Book + Day Book (accounting tabs) ----
    resetDB(); await loginAdmin();
    window.eval(`
      DB.sales.push({id:'sale-cb1', no:'INV-CB-1', customerName:'Cash Customer', date:'${T()}', ts:Date.now(), items:[{name:'Urea', qty:1, unit:'bag', rate:5000, amount:5000}], subtotal:5000, discount:0, total:5000, paid:5000, cashPaid:5000, due:0, method:'cash', cashier:'admin'});
      DB.payments.push({id:'pay-cb1', no:'PAY-1', accountId:'', accountName:'WAPDA', type:'out', category:'Electricity', purpose:'Bijli bill', method:'cash', amount:1234, date:'${T()}', ts:Date.now(), status:'cleared'});
    `);
    window.go('accounting'); await wait(300);
    ev('ac_tab="cashbook"; render();'); await wait(100);
    ok('SEARCH cash book box exists', !!doc.getElementById('ac-cash-search'));
    await typeSearch('ac-cash-search', 'ac_cashSearch', 'bijli');
    ok('SEARCH cash book filters by purpose', bodyHtml().indexOf('Bijli bill') >= 0 && bodyHtml().indexOf('Cash Customer') < 0);
    ok('SEARCH cash book keeps TRUE running balance on filtered row (5000-1234=3766)', bodyHtml().indexOf('3,766') >= 0);
    await typeSearch('ac-cash-search', 'ac_cashSearch', '');
    ok('SEARCH cash book clearing restores full list', bodyHtml().indexOf('Bijli bill') >= 0 && bodyHtml().indexOf('Cash Customer') >= 0);
    ev('ac_tab="daybook"; render();'); await wait(100);
    ok('SEARCH day book box exists', !!doc.getElementById('ac-day-search'));
    await typeSearch('ac-day-search', 'ac_daySearch', 'bijli');
    ok('SEARCH day book filters by purpose', bodyHtml().indexOf('Bijli bill') >= 0 && bodyHtml().indexOf('Cash Customer') < 0);
    await typeSearch('ac-day-search', 'ac_daySearch', 'cash customer');
    ok('SEARCH day book filters by party', bodyHtml().indexOf('Cash Customer') >= 0 && bodyHtml().indexOf('Bijli bill') < 0);
    await typeSearch('ac-day-search', 'ac_daySearch', '');
    ok('SEARCH day book clearing restores full list', bodyHtml().indexOf('Bijli bill') >= 0 && bodyHtml().indexOf('Cash Customer') >= 0);
  } catch (e) { ok('SEARCH section threw: ' + (e && e.message || e), false); }

  try {
    // ---- v1.3.1 Title Case repair + rename cascade + merge fix ----
    const D = new Date().toISOString().slice(0, 10);
    const tc = (x) => window.titleCaseName(x);
    ok('TC titleCase hyphen', tc('LAMBDA-CYHALOTHRIN') === 'Lambda-Cyhalothrin');
    ok('TC titleCase parens + LTR', tc('KAALI (HUMIC ACID 13.50%) 10 LTR') === 'Kaali (Humic Acid 13.50%) 10 Ltr');
    ok('TC titleCase keeps EC/SC/WG', tc('GAZZONER 15% EC 500 ML') === 'Gazzoner 15% EC 500 ml' && tc('FINER 50% SC 200 ML') === 'Finer 50% SC 200 ml' && tc('SULPHUR 80% WG 1 KG') === 'Sulphur 80% WG 1 Kg');
    ok('TC titleCase keeps DAP/NPK/TM', tc('Sona DAP') === 'Sona DAP' && tc('GLANZA (NPK 8:8:6) 500 ML') === 'Glanza (NPK 8:8:6) 500 ml' && tc('TM CANOLA 2KG') === 'TM Canola 2Kg');
    ok('TC titleCase keeps variety/chemical codes', tc('Wheat ARI-20036') === 'Wheat ARI-20036' && tc('Wheat PS 372') === 'Wheat PS 372' && tc('Arooj 22 JPL') === 'Arooj 22 JPL' && tc('Bromoxynil+MCPA 40% EC 400ml') === 'Bromoxynil+MCPA 40% EC 400ml');
    ok('TC titleCase digit-led code gets space', tc('ACETAMEPRID 20%SP') === 'Acetameprid 20% SP' && tc('WALTER SUPER 48% sc350ml') === 'Walter Super 48% SC 350ml');
    ok('TC titleCase units', tc('PUCHING STAR 47% WP 250 GM') === 'Puching Star 47% WP 250 gm' && tc('LAMBDA-CYHALOTHRIN2.5%EC 250ML') === 'Lambda-Cyhalothrin 2.5% EC 250ml');
    ok('TC titleCase keeps Sona Urea + merge target', tc('Sona Urea') === 'Sona Urea' && tc('Humic Acid 4 Ltr') === 'Humic Acid 4 Ltr');
    ok('TC titleCase idempotent', tc('Kaali (Humic Acid 13.50%) 10 Ltr') === 'Kaali (Humic Acid 13.50%) 10 Ltr');

    // repair on fixtures: rename + entry-item cascade + collision guard + flag
    resetDB(); await loginAdmin();
    window.eval(`
      DB.products.push({id:'prd-tc-1', name:'LAMBDA-CYHALOTHRIN2.5%EC 250ML', category:'Pesticide', unit:'bottle', cost:500, price:800, stock:10, batches:[], alertQty:5, active:true, ts:Date.now()});
      DB.products.push({id:'prd-tc-2', name:'Sona DAP', category:'Fertilizer', unit:'bag', cost:3800, price:4200, stock:5, batches:[], alertQty:5, active:true, ts:Date.now()});
      DB.products.push({id:'prd-tc-3', name:'WHEAT TEST', category:'Seed', unit:'kg', cost:100, price:140, stock:5, batches:[], alertQty:5, active:true, ts:Date.now()});
      DB.products.push({id:'prd-tc-4', name:'Wheat Test', category:'Seed', unit:'kg', cost:100, price:140, stock:5, batches:[], alertQty:5, active:true, ts:Date.now()});
      DB.sales.push({id:'sale-tc-1', no:'INV-TC-1', date:'${D}', ts:Date.now(), customerId:null, customerName:'Walk-in', walkin:true, walkinPhone:'', items:[{pid:'prd-tc-1', name:'LAMBDA-CYHALOTHRIN2.5%EC 250ML', qty:2, unit:'bottle', rate:800, cost:500, amount:1600}], subtotal:1600, discount:0, total:1600, paid:1600, due:0, cashPaid:1600, method:'cash', cashier:'admin'});
      DB.purchases.push({id:'pur-tc-1', supplier:'Test Supplier', date:'${D}', ts:Date.now(), status:'received', items:[{pid:'prd-tc-1', name:'LAMBDA-CYHALOTHRIN2.5%EC 250ML', qty:5, unit:'bottle', cost:500, recQty:5}], total:2500});
      DB.holds.push({id:'hold-tc-1', customerId:'cus-a', customerName:'Test Customer A', status:'active', stockDeducted:true, date:'${D}', ts:Date.now(), items:[{pid:'prd-tc-1', name:'LAMBDA-CYHALOTHRIN2.5%EC 250ML', qty:1, unit:'bottle', rate:800}]});
    `);
    window.migrateDB();
    ok('TC repair renames product', DBget().products.find(p => p.id === 'prd-tc-1').name === 'Lambda-Cyhalothrin 2.5% EC 250ml');
    ok('TC repair renames old sale item', DBget().sales.find(x => x.no === 'INV-TC-1').items[0].name === 'Lambda-Cyhalothrin 2.5% EC 250ml');
    ok('TC repair renames old purchase item', DBget().purchases.find(o => o.id === 'pur-tc-1').items[0].name === 'Lambda-Cyhalothrin 2.5% EC 250ml');
    ok('TC repair renames old hold item', DBget().holds.find(h => h.id === 'hold-tc-1').items[0].name === 'Lambda-Cyhalothrin 2.5% EC 250ml');
    ok('TC repair leaves amounts alone', DBget().sales.find(x => x.no === 'INV-TC-1').total === 1600 && DBget().sales.find(x => x.no === 'INV-TC-1').items[0].qty === 2 && DBget().sales.find(x => x.no === 'INV-TC-1').items[0].rate === 800 && DBget().sales.find(x => x.no === 'INV-TC-1').items[0].amount === 1600 && DBget().purchases.find(o => o.id === 'pur-tc-1').total === 2500);
    ok('TC repair leaves already-correct names alone', DBget().products.find(p => p.id === 'prd-tc-2').name === 'Sona DAP');
    ok('TC collision guard: both colliding products unchanged', DBget().products.find(p => p.id === 'prd-tc-3').name === 'WHEAT TEST' && DBget().products.find(p => p.id === 'prd-tc-4').name === 'Wheat Test');
    ok('TC repair sets one-time flag', DBget().settings.titleCaseNamesDone === true);
    ok('TC repair logs the rename', DBget().logs.some(l => l.action === 'Product names Title Case'));
    window.eval(`DB.products.find(p=>p.id==='prd-tc-1').name='LAMBDA-CYHALOTHRIN2.5%EC 250ML';`);
    window.migrateDB();
    ok('TC flag prevents second run', DBget().products.find(p => p.id === 'prd-tc-1').name === 'LAMBDA-CYHALOTHRIN2.5%EC 250ML');

    // saveProduct rename cascade + no-op guard
    window.eval(`
      DB.products.push({id:'prd-sp-1', name:'TEST PRODUCT ALPHA', sku:'', manufacturer:'', notes:'', barcode:'', batchNo:'', mfg:'', exp:'', companyId:'', priority:'medium', category:'Pesticide', unit:'bottle', cost:500, price:800, stock:10, batches:[], alertQty:5, active:true, ts:Date.now()});
      DB.sales.push({id:'sale-sp-1', no:'INV-SP-1', date:'${D}', ts:Date.now(), customerId:null, customerName:'Walk-in', walkin:true, walkinPhone:'', items:[{pid:'prd-sp-1', name:'TEST PRODUCT ALPHA', qty:1, unit:'bottle', rate:800, cost:500, amount:800}], subtotal:800, discount:0, total:800, paid:800, due:0, cashPaid:800, method:'cash', cashier:'admin'});
      DB.purchases.push({id:'pur-sp-1', supplier:'Test Supplier', date:'${D}', ts:Date.now(), status:'received', items:[{pid:'prd-sp-1', name:'TEST PRODUCT ALPHA', qty:3, unit:'bottle', cost:500, recQty:3}], total:1500});
      DB.holds.push({id:'hold-sp-1', customerId:'cus-a', customerName:'Test Customer A', status:'active', stockDeducted:true, date:'${D}', ts:Date.now(), items:[{pid:'prd-sp-1', name:'TEST PRODUCT ALPHA', qty:1, unit:'bottle', rate:800}]});
    `);
    window.openProduct('prd-sp-1');
    await wait(300);
    doc.getElementById('f-name').value = 'New Name Beta';
    window.saveProduct('prd-sp-1');
    await wait(200);
    ok('SP rename updates product', DBget().products.find(p => p.id === 'prd-sp-1').name === 'New Name Beta');
    ok('SP rename updates old sale item name', DBget().sales.find(x => x.no === 'INV-SP-1').items[0].name === 'New Name Beta');
    ok('SP rename updates old purchase item name', DBget().purchases.find(o => o.id === 'pur-sp-1').items[0].name === 'New Name Beta');
    ok('SP rename updates old hold item name', DBget().holds.find(h => h.id === 'hold-sp-1').items[0].name === 'New Name Beta');
    ok('SP rename leaves amounts alone', DBget().sales.find(x => x.no === 'INV-SP-1').total === 800);
    window.eval(`DB.sales.find(x=>x.no==='INV-SP-1').items[0].name='Stale Name';`);
    window.openProduct('prd-sp-1');
    await wait(300);
    window.saveProduct('prd-sp-1');
    await wait(200);
    ok('SP no-op save rewrites nothing', DBget().sales.find(x => x.no === 'INV-SP-1').items[0].name === 'Stale Name');
    window.openProduct('prd-sp-1');
    await wait(300);
    doc.getElementById('f-name').value = 'NEW NAME BETA';
    window.saveProduct('prd-sp-1');
    await wait(200);
    ok('SP case-only rename cascades too', DBget().sales.find(x => x.no === 'INV-SP-1').items[0].name === 'NEW NAME BETA');

    // merge: sale item name follows target (was pid-only) + new target name cascades
    window.eval(`
      DB.products.push({id:'prd-mg-src', name:'MERGE SOURCE', category:'Pesticide', unit:'bottle', cost:400, price:700, stock:5, batches:[], alertQty:5, active:true, ts:Date.now()});
      DB.products.push({id:'prd-mg-tgt', name:'MERGE TARGET', category:'Pesticide', unit:'bottle', cost:450, price:750, stock:5, batches:[], alertQty:5, active:true, ts:Date.now()});
      DB.sales.push({id:'sale-mg-1', no:'INV-MG-1', date:'${D}', ts:Date.now(), customerId:null, customerName:'Walk-in', walkin:true, walkinPhone:'', items:[{pid:'prd-mg-src', name:'MERGE SOURCE', qty:1, unit:'bottle', rate:700, cost:400, amount:700}], subtotal:700, discount:0, total:700, paid:700, due:0, cashPaid:700, method:'cash', cashier:'admin'});
      DB.sales.push({id:'sale-mg-2', no:'INV-MG-2', date:'${D}', ts:Date.now(), customerId:null, customerName:'Walk-in', walkin:true, walkinPhone:'', items:[{pid:'prd-mg-tgt', name:'MERGE TARGET', qty:1, unit:'bottle', rate:750, cost:450, amount:750}], subtotal:750, discount:0, total:750, paid:750, due:0, cashPaid:750, method:'cash', cashier:'admin'});
    `);
    const mg = window.mergeProducts('prd-mg-src', 'prd-mg-tgt');
    ok('MG merge ok', mg.ok === true);
    ok('MG merge updates sale item pid + name to target', DBget().sales.find(x => x.no === 'INV-MG-1').items[0].pid === 'prd-mg-tgt' && DBget().sales.find(x => x.no === 'INV-MG-1').items[0].name === 'MERGE TARGET');
    window.eval(`
      DB.products.push({id:'prd-mg-src2', name:'MERGE SOURCE 2', category:'Pesticide', unit:'bottle', cost:400, price:700, stock:5, batches:[], alertQty:5, active:true, ts:Date.now()});
      DB.sales.push({id:'sale-mg-3', no:'INV-MG-3', date:'${D}', ts:Date.now(), customerId:null, customerName:'Walk-in', walkin:true, walkinPhone:'', items:[{pid:'prd-mg-src2', name:'MERGE SOURCE 2', qty:1, unit:'bottle', rate:700, cost:400, amount:700}], subtotal:700, discount:0, total:700, paid:700, due:0, cashPaid:700, method:'cash', cashier:'admin'});
    `);
    const mg2 = window.mergeProducts('prd-mg-src2', 'prd-mg-tgt', 'Brand New Name');
    ok('MG merge with new name ok', mg2.ok === true && DBget().products.find(p => p.id === 'prd-mg-tgt').name === 'Brand New Name');
    ok('MG merge new name reaches target old sale items', DBget().sales.find(x => x.no === 'INV-MG-2').items[0].name === 'Brand New Name');
    ok('MG merge new name reaches source sale items', DBget().sales.find(x => x.no === 'INV-MG-3').items[0].name === 'Brand New Name');

    // BKUP: saving a sale no longer triggers an immediate backup (daily only)
    resetDB(); await loginAdmin();
    window.eval(`
      DB.products.push({id:'prd-bk-1', name:'Backup Test Product', category:'Pesticide', unit:'bottle', cost:500, price:800, stock:20, batches:[{id:'b-bk-1', qty:20, origQty:20, cost:500, date:'${D}', ref:'purchase Test', expiry:'2027-06-30', batchNo:'B-BK', mfg:''}], alertQty:5, active:true, ts:Date.now()});
      DB.customers.push({id:'cus-bk-1', name:'Backup Test Customer', phone:'0300-1111111', village:'Village X', accType:'regular', ledgerType:'regular', creditLimit:0, markupRate:0, seasonCloses:[], opening:0, openingDir:'owed', ts:Date.now()});
    `);
    const _origBackupNow = window.backupNow;
    let backupCalls = 0;
    window.backupNow = function(){ backupCalls++; };
    const salesBeforeBk = DBget().sales.length;
    window.eval(`newDraft(); draft.customerId='cus-bk-1'; draft.customerName='Backup Test Customer'; draft.walkin=false; draft.method='cash'; draft.items=[{pid:'prd-bk-1', name:'Backup Test Product', unit:'bottle', qty:1, rate:800}];`);
    window.saveSale(false);
    await wait(300);
    ok('BKUP saving a sale does not trigger backupNow', backupCalls === 0 && DBget().sales.length === salesBeforeBk + 1, 'backupCalls=' + backupCalls + ' sales=' + DBget().sales.length + ' before=' + salesBeforeBk);
    window.backupNow = _origBackupNow;
  } catch (e) { ok('TITLECASE section threw: ' + (e && e.message || e), false); }

  // ================= v1.3.9 round 2 sweep fixes =================
  try {
    const mkProd = (id, name, stock, cost) => window.eval(`DB.products.push({id:'${id}',name:'${name}',sku:'SKU-${id}',barcode:'',category:'General',manufacturer:'',unit:'piece',cost:${cost||100},price:200,stock:${stock},alertQty:1,active:true,ts:Date.now(),batches:[{id:'bt-${id}',qty:${stock},origQty:${stock},cost:${cost||100},date:todayStr(),ref:'opening balance',expiry:'',batchNo:'',mfg:'',warehouseId:'wh-shop'}]});`);
    // H1 negative tendered + H2 phantom product + resume-parked keep-until-save
    resetDB(); await loginAdmin(); mkProd('prd-r2-1','R2 Widget',10);
    window.eval(`newDraft(); draft.method='cash'; draft.tendered=-500; draft.items=[{pid:'prd-r2-1',name:'R2 Widget',unit:'piece',qty:2,rate:200}];`);
    window.saveSale(false); await wait(200);
    ok('R2 H1 negative tendered clamps paid/cashPaid to 0', DBget().sales.length===1 && DBget().sales[0].paid===0 && DBget().sales[0].cashPaid===0 && DBget().sales[0].due===400, JSON.stringify(DBget().sales[0]&&[DBget().sales[0].paid,DBget().sales[0].cashPaid,DBget().sales[0].due]));
    window.eval(`newDraft(); draft.method='cash'; draft.tendered=1000; draft.items=[{pid:'prd-gone',name:'Ghost Product',unit:'piece',qty:1,rate:200}];`);
    window.saveSale(false); await wait(100);
    ok('R2 H2 phantom sale (deleted product) blocked', DBget().sales.length===1);
    window.eval(`draft.walkinName='Ghost Buyer';`);
    window.saveHold(); await wait(100);
    ok('R2 H2 phantom hold blocked', DBget().holds.length===0);
    window.eval(`DB.parked.unshift({id:'park-r2',ts:Date.now(),customerId:'',walkin:true,customerName:'',walkinName:'Park Buyer',walkinPhone:'',cashier:'Shop Owner',items:[{pid:'prd-r2-1',name:'R2 Widget',unit:'piece',qty:1,rate:200}],discount:0,discMode:'rs',method:'cash',tendered:200,date:todayStr()}); saveDB();`);
    window.resumePark('park-r2'); await wait(100);
    ok('R2 resume parked keeps record until save', DBget().parked.some(p=>p.id==='park-r2') && window.eval('draft.parkedId')==='park-r2');
    window.saveSale(false); await wait(200);
    ok('R2 parked consumed after sale saved', !DBget().parked.some(p=>p.id==='park-r2') && DBget().sales.length===2);
    // H11 returned edit refusal leaves draft; L1 batchSel preserved
    window.eval(`DB.sales.unshift({id:'sale-ret',no:'INV-RET-1',date:todayStr(),ts:Date.now(),customerId:null,customerName:'Walk-in',items:[{pid:'prd-r2-1',name:'R2 Widget',qty:1,unit:'piece',rate:200,cost:100,amount:200,batches:[]}],subtotal:200,discount:0,total:0,paid:0,due:0,cashPaid:0,method:'returned'}); newDraft(); draft.items=[{pid:'prd-r2-1',name:'Sentinel',unit:'piece',qty:1,rate:1}];`);
    window.editSale('sale-ret'); await wait(100);
    ok('R2 H11 returned sale edit refused before draft mutation', window.eval('draft.items[0].name')==='Sentinel' && !window.eval('draft.editSaleId'));
    const _bsSale = DBget().sales.find(s=>s.method==='cash');
    window.eval(`DB.sales.find(s=>s.id==='${_bsSale.id}').items[0].batchSel='bt-prd-r2-1';`);
    window.editSale(_bsSale.id); await wait(100);
    ok('R2 L1 editSale preserves batchSel', window.eval('draft.items[0].batchSel')==='bt-prd-r2-1');
    window.eval(`newDraft();`);
    // H3 csvEsc + import revalidate + numeric commas
    ok('R2 H3 csvEsc formula-injection guard', window.eval(`csvEsc('=2+2')`)==="'=2+2" && window.eval(`csvEsc('@x')`)==="'@x" && window.eval(`csvEsc('normal')`)==='normal');
    window.eval(`openProductImport(); importRows=[{name:'R2 Widget',sku:'SKU-NEW1',barcode:'',category:'General',manufacturer:'',unit:'piece',cost:1,price:2,stock:0,alertQty:5,batchNo:'',mfg:'',exp:'',notes:''}]; importPreviewReplace=true; importSkippedDup=0; document.getElementById('imp-replace').checked=false;`);
    const _prodBefore = DBget().products.length;
    window.doImportProducts(); await wait(100);
    ok('R2 H3 replace toggled off after preview: duplicates revalidated/skipped', DBget().products.length===_prodBefore);
    window.eval(`openProductImport(); importRows=[{name:'Brand New R2',sku:'SKU-NEW2',barcode:'',category:'General',manufacturer:'',unit:'piece',cost:1,price:2,stock:0,alertQty:5,batchNo:'',mfg:'',exp:'',notes:''}]; importPreviewReplace=false; importSkippedDup=2; document.getElementById('imp-replace').checked=true;`);
    window.doImportProducts(); await wait(100);
    ok('R2 H3 replace toggled on after preview with skips: blocked, nothing deleted', DBget().products.length===_prodBefore && DBget().products.some(p=>p.id==='prd-r2-1'));
    window.closeModal();
    try {
      window.eval(`openProductImport();`);
      const _csvFile = new window.File(['name,cost,price,stock\nComma Prod,"1,500","2,000",3\n'], 't.csv', {type:'text/csv'});
      window.importProductsFile({files:[_csvFile]}); await wait(400);
      ok('R2 H3 CSV numeric commas parsed', window.eval('importRows.length')===1 && window.eval('importRows[0].cost')===1500 && window.eval('importRows[0].price')===2000, 'rows='+window.eval('JSON.stringify(importRows)'));
      window.closeModal();
    } catch(e) { ok('R2 H3 CSV numeric commas parsed', false, e.message); }
    // H4 backup + sync payload strip; H5 tombstone clamp; H12 batch merge; M4 restore origQty
    window.eval(`DB.settings.adminPin='1111'; DB.settings.staffPin='2222';`);
    const _bp = window.eval(`backupPayload()`);
    ok('R2 H4 backup strips license+PINs, keeps users', !_bp.data.settings.license && !_bp.data.settings.adminPin && !_bp.data.settings.staffPin && Array.isArray(_bp.data.users) && _bp.data.users.length>0);
    window.eval(`window.__cap=null; window.__origSheetCall=sheetCall; sheetCall=function(a,p){ window.__cap=p; return Promise.resolve({ok:true,seq:9}); };`);
    await window.sheetPush(false); await wait(100);
    ok('R2 H4 sync payload strips license+PINs, keeps user hashes', window.eval('!!window.__cap') && !window.eval('window.__cap.db.settings.license') && !window.eval('window.__cap.db.settings.adminPin') && window.eval('window.__cap.db.users.length')>0 && !!window.eval('window.__cap.db.users[0].hash||window.__cap.db.users[0].passwordHash||window.__cap.db.users[0].salt'));
    window.eval(`sheetCall=window.__origSheetCall; delete DB.settings.adminPin; delete DB.settings.staffPin;`);
    ok('R2 H5 future-ts record blocked by tombstone', window.eval(`tombstoneBlocks({id:'x1',ts:Date.now()+10*365*86400000},{x1:Date.now()})`)===true);
    const _merged = window.eval(`mergeProductRecords({id:'p1',name:'A',ts:1000,stock:7,batches:[{id:'b1',qty:7,origQty:10,cost:5}]},{id:'p1',name:'A',ts:2000,stock:8,batches:[{id:'b1',qty:8,origQty:10,cost:5}]})`);
    ok('R2 H12 concurrent batch merge takes min qty', _merged.batches[0].qty===7 && _merged.stock===7, JSON.stringify(_merged.batches));
    resetDB(); await loginAdmin(); mkProd('prd-r2-2','R2 Restore',5,100);
    window.eval(`DB.products[0].batches[0].qty=3; DB.products[0].stock=3; restoreStockToBatch(DB.products[0],2,100,'sale reversal');`);
    ok('R2 M4 restoreStockToBatch never raises origQty', DBget().products[0].batches[0].qty===5 && DBget().products[0].batches[0].origQty===5);
    // H6 validate
    ok('R2 H6 restore deep-validate rejects bad shapes', window.eval(`validateRestoreData({settings:{},sales:'x',payments:[],purchases:[],customers:[],suppliers:[],products:[],users:[]})`)!=='' && window.eval(`validateRestoreData({settings:{},sales:[{items:'x'}],payments:[],purchases:[],customers:[],suppliers:[],products:[],users:[]})`)!=='' && window.eval(`validateRestoreData({settings:{},sales:[],payments:[],purchases:[],customers:[],suppliers:[],products:[],users:[]})`)==='');
    // H8 dedupe suppliers
    resetDB(); await loginAdmin();
    window.eval(`DB.suppliers=[{id:'sup-a',name:'Acme Traders',phone:'',opening:1000,openingDir:'owed',ts:1000},{id:'sup-b',name:'acme traders',phone:'0300-123',opening:400,openingDir:'advance',ts:2000}];
      DB.payments=[{id:'pay-a',no:'R1',date:todayStr(),ts:1,type:'out',amount:100,method:'cash',status:'cleared',kind:'supplier',accountId:'sup-a',accountName:'Acme Traders'}];
      DB.cheques=[{id:'chq-a',partyType:'supplier',partyId:'sup-a',partyName:'Acme Traders',amount:50,status:'pending'}];
      DB.journals=[{id:'jr-a',fromAccountId:'sup-a',toAccountId:'CASH',amount:10,date:todayStr(),ts:1}];
      dedupeSuppliersByName();`);
    const _sup = DBget().suppliers;
    ok('R2 H8 dedupe suppliers merges opening/phone + repoints pay/cheque/journal', _sup.length===1 && _sup[0].id==='sup-b' && _sup[0].opening===600 && _sup[0].openingDir==='owed' && _sup[0].phone==='0300-123' && DBget().payments[0].accountId==='sup-b' && DBget().cheques[0].partyId==='sup-b' && DBget().journals[0].fromAccountId==='sup-b', JSON.stringify(_sup));
    // H9 hold payments blocked
    window.eval(`DB.payments.unshift({id:'pay-hold',no:'R2',date:todayStr(),ts:2,type:'in',amount:500,method:'cash',status:'cleared',kind:'hold-advance',accountId:null,accountName:'Buyer'});`);
    window.delPayment('pay-hold'); window.editPayment('pay-hold'); await wait(100);
    ok('R2 H9 hold-advance payment edit/delete blocked', DBget().payments.some(p=>p.id==='pay-hold'));
    // H10+M5 merge products batchless + purchase repoint rule
    resetDB(); await loginAdmin();
    window.eval(`DB.products.push({id:'prd-src',name:'Merge Src',sku:'S1',unit:'piece',cost:10,price:20,stock:5,batches:[],active:true,ts:1});
      DB.products.push({id:'prd-tgt',name:'Merge Tgt',sku:'S2',unit:'piece',cost:10,price:20,stock:3,active:true,ts:1,batches:[{id:'bt-tgt',qty:3,origQty:3,cost:10,date:todayStr(),ref:'opening balance',warehouseId:'wh-shop'}]});
      DB.products.push({id:'prd-oth',name:'Merge Src',sku:'S3',unit:'piece',cost:10,price:20,stock:1,active:true,ts:1,batches:[{id:'bt-oth',qty:1,origQty:1,cost:10,date:todayStr(),ref:'opening balance',warehouseId:'wh-shop'}]});
      DB.purchases.push({id:'pur-m5',supplier:'X',date:todayStr(),ts:1,status:'received',total:10,advance:0,items:[{pid:'prd-oth',name:'Merge Src',qty:1,recQty:1,cost:10,unit:'piece'}]});
      window.__mr=mergeProducts('prd-src','prd-tgt','');`);
    ok('R2 H10 merge preserves batchless stock', window.eval('window.__mr.ok')===true && DBget().products.find(p=>p.id==='prd-tgt').stock===8, 'stock='+(DBget().products.find(p=>p.id==='prd-tgt')||{}).stock);
    ok('R2 M5 purchase name-fallback only when pid unresolvable', DBget().purchases[0].items[0].pid==='prd-oth');
    // M6 delProduct guards + M8 exact duplicate + M9 lock
    window.eval(`DB.parked.push({id:'park-m6',ts:1,items:[{pid:'prd-tgt',name:'Merge Tgt',qty:1,rate:20,unit:'piece'}]}); DB.products.find(p=>p.id==='prd-tgt').stock=0;`);
    window.delProduct('prd-tgt'); await wait(50);
    ok('R2 M6 delProduct blocked by parked reference', DBget().products.some(p=>p.id==='prd-tgt'));
    window.eval(`openProduct(''); document.getElementById('f-name').value='Merge Tgt'; document.getElementById('f-sku').value='SKU-UNIQUE-9';`);
    const _pc = DBget().products.length;
    window.saveProduct(''); await wait(50);
    ok('R2 M8 exact duplicate product name hard-blocked', DBget().products.length===_pc);
    window.closeModal();
    window.eval(`DB.products.find(p=>p.id==='prd-tgt').locked=true;`);
    window.adjustStock('prd-tgt'); await wait(50);
    ok('R2 M9 adjustStock respects record lock', !doc.getElementById('adj-qty'));
    window.eval(`DB.products.find(p=>p.id==='prd-tgt').locked=false;`);
    // M1/M2/M3 purchases: batch in other product, pid-first, adjust copies fields + status
    resetDB(); await loginAdmin(); mkProd('prd-p1','Purch Prod',0,50); mkProd('prd-p2','Other Prod',4,50);
    window.eval(`DB.products.find(p=>p.id==='prd-p2').batches[0].id='bt-shared'; DB.products.find(p=>p.id==='prd-p2').batches[0].expiry='2030-01-01'; DB.products.find(p=>p.id==='prd-p2').batches[0].warehouseId='wh-godown'; DB.products.find(p=>p.id==='prd-p2').batches[0].batchNo='B-9';
      DB.purchases.push({id:'pur-r2',supplier:'Sup',date:todayStr(),ts:1,status:'partial',goodsTotal:500,landed:0,total:500,advance:0,balance:500,items:[{pid:'prd-p1',name:'Old Name Snapshot',qty:10,recQty:4,returnedQty:6,cost:50,unit:'piece',amount:200,batchIds:[{bid:'bt-shared',qty:4}]}]});`);
    window.delPurchase('pur-r2'); await wait(100);
    ok('R2 M2 delPurchase reverses batch wherever it lives', DBget().purchases.length===0 && DBget().products.find(p=>p.id==='prd-p2').stock===0, 'stock='+(DBget().products.find(p=>p.id==='prd-p2')||{}).stock);
    window.eval(`DB.products.find(p=>p.id==='prd-p2').batches[0].qty=4; DB.products.find(p=>p.id==='prd-p2').stock=4;
      DB.purchases.push({id:'pur-r3',supplier:'Sup',date:todayStr(),ts:1,status:'partial',goodsTotal:500,landed:0,total:500,advance:0,balance:500,items:[{pid:'prd-p1',name:'Old Name Snapshot',qty:10,recQty:2,returnedQty:6,cost:50,unit:'piece',amount:100,batchIds:[{bid:'bt-shared',qty:2}]}]});
      adjustReceived('pur-r3'); document.getElementById('ar-0').value='4';`);
    window.doAdjustReceived('pur-r3'); await wait(100);
    const _p1 = DBget().products.find(p=>p.id==='prd-p1');
    const _nb = (_p1.batches||[]).find(b=>b.qty===2);
    ok('R2 M1/M3 adjust-received pid-first, new batch copies expiry/batchNo/warehouse, status uses returnedQty', !!_nb && _nb.expiry==='2030-01-01' && _nb.batchNo==='B-9' && _nb.warehouseId==='wh-godown' && DBget().purchases[0].status==='received', JSON.stringify(_p1.batches)+' status='+DBget().purchases[0].status);
    // M12 rename cascade + M13 delHold + M16 ts bumps
    resetDB(); await loginAdmin();
    window.eval(`DB.suppliers.push({id:'sup-rn',name:'Old Sup',phone:'',opening:0,ts:1});
      DB.payments.push({id:'pay-rn',no:'R9',date:todayStr(),ts:1,type:'out',amount:10,method:'cash',status:'cleared',kind:'supplier',accountId:null,accountName:'Old Sup'});
      DB.cheques.push({id:'chq-rn',partyType:'supplier',partyId:null,partyName:'Old Sup',amount:10,status:'pending',ts:1});
      openSupplier('sup-rn'); document.getElementById('sup-name').value='New Sup';`);
    window.saveSupplier('sup-rn'); await wait(100);
    ok('R2 M12 supplier rename cascades name-only payment + cheque', DBget().payments[0].accountName==='New Sup' && DBget().cheques[0].partyName==='New Sup');
    window.eval(`DB.holds.push({id:'hold-adv',customerId:null,customerName:'Buyer',date:todayStr(),ts:1,items:[],total:1000,advance:300,status:'active',stockDeducted:false});`);
    window.delHold('hold-adv'); await wait(50);
    ok('R2 M13 delHold blocked when advance taken', DBget().holds.some(h=>h.id==='hold-adv'));
    const _tsBefore = 1;
    window.eval(`DB.tempLedger.push({id:'tmp-r2',date:todayStr(),ts:${_tsBefore},type:'in',amount:10,desc:'x'}); openTempEntry('tmp-r2'); document.getElementById('te-amt').value='20';`);
    window.saveTempEntry('tmp-r2'); await wait(50);
    ok('R2 M16 temp entry edit bumps ts', DBget().tempLedger[0].ts>_tsBefore);
    window.eval(`DB.sales.push({id:'sale-casc',no:'INV-C1',date:todayStr(),ts:1,customerId:null,customerName:'W',items:[{pid:'prd-x',name:'Old P',qty:1,unit:'piece',rate:1,cost:0,amount:1}],total:1,paid:1,due:0,cashPaid:1,method:'cash'}); cascadeProductName('prd-x','New P');`);
    ok('R2 M16 cascadeProductName bumps touched record ts', DBget().sales[0].items[0].name==='New P' && DBget().sales[0].ts>1);
    // M17 payment edit preserve account + M18 reports + M20 profit groups + L12/L19
    resetDB(); await loginAdmin();
    window.eval(`DB.payments.push({id:'pay-m17',no:'R17',date:todayStr(),ts:1,type:'in',amount:100,method:'cash',status:'cleared',kind:'customer',accountId:'cus-gone',accountName:'Gone Customer'});`);
    window.openPayment('in','','pay-m17','customer'); await wait(100);
    ok('R2 M17 payment edit preserves current account option', doc.getElementById('p-acc').value==='cus-gone', 'val='+doc.getElementById('p-acc').value);
    window.closeModal();
    window.eval(`DB.sales=[
      {id:'s-cash',no:'INV-1',date:todayStr(),ts:1,customerId:null,customerName:'W',items:[{pid:'',name:'A',qty:1,unit:'piece',rate:1000,cost:600,amount:1000}],subtotal:1000,discount:100,total:900,paid:900,due:0,cashPaid:900,method:'cash',cashier:'C1'},
      {id:'s-bank',no:'INV-2',date:todayStr(),ts:2,customerId:null,customerName:'W',items:[{pid:'',name:'A',qty:1,unit:'piece',rate:500,cost:300,amount:500}],subtotal:500,discount:0,total:500,paid:500,due:0,cashPaid:0,method:'bank',cashier:'C1'},
      {id:'s-cred',no:'INV-3',date:todayStr(),ts:3,customerId:'cus-1',customerName:'Cust',items:[{pid:'',name:'A',qty:1,unit:'piece',rate:800,cost:500,amount:800}],subtotal:800,discount:0,total:800,paid:300,due:500,cashPaid:300,method:'credit',cashier:'C1'}];
      repFrom=todayStr(); repTo=todayStr(); hideAmounts=false;`);
    const _repHtml = window.eval(`vReports()`);
    ok('R2 M18 reports cash=cashPaid bank=paid-cashPaid credit=due', _repHtml.includes('Cash Sales') && _repHtml.includes(window.fmt(1200)) && _repHtml.includes(window.fmt(500)) && _repHtml.includes(window.fmt(500)), 'cash1200/bank500/due500');
    const _pg = window.eval(`ac_profitGroups(todayStr(),todayStr())`);
    ok('R2 M20 profit groups sales net of discount', _pg.byProduct[0].sales===2200 && _pg.byParty.reduce((a,r)=>a+r.sales,0)===2200, JSON.stringify(_pg.byProduct));
    window.eval(`DB.payments.push({id:'pay-nan',no:'RN',date:todayStr(),ts:1,type:'in',amount:'x',method:'cash',status:'cleared',accountId:null,accountName:'N'}); cashRecon();`);
    ok('R2 L12 cashRecon NaN guard', !(doc.getElementById('modal-root').innerHTML||'').includes('NaN'));
    window.closeModal();
    ok('R2 L19 dead savePins removed', window.eval(`typeof savePins`)==='undefined');
    // M26/M7 settings validate-before-mutate + opening cash clamp
    window.go('settings'); await wait(300);
    const _shopBefore = DBget().settings.shopName;
    window.eval(`document.getElementById('s-name').value='Changed Name'; document.getElementById('s-startdate').value='2999-01-01';`);
    window.saveSettings(); await wait(100);
    ok('R2 M26 saveSettings validates before mutating', DBget().settings.shopName===_shopBefore, 'shop='+DBget().settings.shopName);
    window.eval(`document.getElementById('s-startdate').value=todayStr(); document.getElementById('s-cash').value='-100';`);
    window.saveSettings(); await wait(100);
    ok('R2 M7 opening cash clamped >=0 in settings', DBget().settings.openingCash===0);
    // M27 follow-up push after in-flight edit; M25 quota no push; licence grace; M29 bulk clamp
    window.eval(`window.__sched=0; window.__origSched=scheduleSheetPush; scheduleSheetPush=function(){ window.__sched++; };
      window.__origSheetCall2=sheetCall; sheetCall=function(a,p){ DB.savedAt=Number(DB.savedAt||0)+1000; return Promise.resolve({ok:true,seq:10}); };`);
    await window.sheetPush(false); await wait(100);
    ok('R2 M27 edit during push schedules follow-up push', window.eval('window.__sched')>=1, 'sched='+window.eval('window.__sched'));
    window.eval(`sheetCall=window.__origSheetCall2;`);
    let _quotaOk = false;
    try {
      window.eval(`window.__sched=0; window.__origSetItem=Storage.prototype.setItem;
        Storage.prototype.setItem=function(){ throw new Error('quota'); };`);
      const _sv = window.eval(`saveDB()`);
      _quotaOk = (_sv===false && window.eval('window.__sched')===0);
      window.eval(`Storage.prototype.setItem=window.__origSetItem;`);
    } catch(e) { _quotaOk = false; }
    ok('R2 M25 saveDB quota failure does not schedule sync push', _quotaOk);
    window.eval(`scheduleSheetPush=window.__origSched; DB.settings.license={key:'AMPOS-TEST-SHOP-ABCD-LZZB',type:'lifetime',activatedAt:Date.now(),expiresAt:null,status:'active',lastCheck:Date.now()+86400000};`);
    ok('R2 lifetime future lastCheck: grace=0 lekin billing open (v1.3.10)', window.eval(`License.graceDaysLeft()`)===0 && window.eval(`License.canBill()`)===true);
    resetDB(); await loginAdmin();
    window.eval(`DB.customers.push({id:'cus-bulk',name:'Bulk Cust',phone:'',village:'',accType:'regular',ledgerType:'regular',creditLimit:500,opening:0,openingDir:'owed',ts:1}); ctr_bulkSel={'cus-bulk':true}; ctr_bulkEditModal();
      document.getElementById('ctr-bulk-chk-limit').checked=true; document.getElementById('ctr-bulk-limit').value='-500';`);
    window.ctr_bulkSave(); await wait(100);
    ok('R2 M29 bulk creditLimit clamped >=0', DBget().customers[0].creditLimit===0);
  } catch (e) { ok('R2 section threw: ' + (e && e.message || e), false); }

  // ================= MOBILE — ≤520px responsive CSS (v1.3.1, 9 Dec 2026) =================
  // jsdom does not apply media queries, so assert the rules exist in the built CSS
  // text and that key views carry no fixed min-width that would overflow a 360px phone.
  try {
    const builtCss = fs.readFileSync(path.join(__dirname, 'src', 'index.html'), 'utf-8');
    // Two ≤520px blocks exist: the one-line .welcome-feats rule and the full
    // responsive block — pick the one that starts with the .grid2 rule.
    let css520 = '';
    for (const m of builtCss.matchAll(/@media\s*\(\s*max-width\s*:\s*520px\s*\)\s*\{/g)) {
      const seg = builtCss.slice(m.index, m.index + 1500);
      if (seg.slice(0, 700).includes('.grid2,.grid3,.grid4{grid-template-columns:1fr}')) { css520 = seg.slice(0, seg.indexOf('\n}\n') + 1); break; }
    }
    ok('MOB ≤520px media block exists in built app', !!css520, css520 ? 'block chars=' + css520.length : 'not found');
    ok('MOB grids collapse to 1 column at ≤520px', /\.grid2\s*,\s*\.grid3\s*,\s*\.grid4\s*\{\s*grid-template-columns\s*:\s*1fr/.test(css520));
    ok('MOB rows stack to one column at ≤520px (totals stay horizontal)', /\.row:not\(\.tot\):not\(\.small\)\s*\{\s*flex-direction\s*:\s*column/.test(css520));
    ok('MOB tabs wrap at ≤520px', /\.tabs\s*\{\s*flex-wrap\s*:\s*wrap/.test(css520));
    ok('MOB toolbars wrap and search takes a full row at ≤520px', /\.toolbar\s*\{\s*flex-wrap\s*:\s*wrap/.test(css520) && /\.toolbar\s+\.grow\s*\{\s*flex\s*:\s*1\s+1\s+100%/.test(css520));
    ok('MOB tables scroll inside their own box at ≤520px', /table\.tbl\s*\{\s*display\s*:\s*block[^}]*overflow-x\s*:\s*auto/.test(css520));
    ok('MOB toasts fit the viewport at ≤520px', /#toast-root\s*\{\s*left\s*:\s*12px;\s*right\s*:\s*12px/.test(css520));
    ok('MOB modal footer wraps at ≤520px', /\.modal-f\s*\{\s*flex-wrap\s*:\s*wrap/.test(css520));
    // v1.3.1 min-width:0 fix (900px block): grid/flex children may shrink below
    // their content width, so a wide child (New Sale items table, min-content
    // ~600px) cannot force the whole card/view past 360px.
    ok('MOB grid/flex children may shrink (min-width:0) at ≤900px', /\.sale-grid>\*,\.row>\*,\.grid2>\*,\.grid3>\*,\.grid4>\*\s*\{\s*min-width\s*:\s*0/.test(builtCss));
    // No view HTML forces a fixed min-width wider than a phone.
    const srcHtml = fs.readFileSync(path.join(__dirname, 'pos-base.html'), 'utf-8');
    const wideMin = (srcHtml.match(/min-width\s*:\s*(\d+)px/g) || []).map((m) => parseInt(m.replace(/\D+/g, ''), 10)).filter((n) => n > 360);
    ok('MOB no min-width over 360px in source HTML', wideMin.length === 0, 'wide=' + wideMin.join(','));
    // Settings view: outer row has no fixed width, so it can stack on mobile.
    await loginAdmin();
    window.go('settings'); await wait(500);
    const setHtml = doc.getElementById('view-body').innerHTML || '';
    ok('MOB settings view has no fixed-width inline style', !/min-width\s*:\s*[4-9]\d\dpx/.test(setHtml) && !/width\s*:\s*[4-9]\d\dpx/.test(setHtml));
    window.go('dashboard'); await wait(100);
  } catch (e) { ok('MOBILE section threw: ' + (e && e.message || e), false); }

  } catch (e) {
    t.push(['FAIL exception: ' + (e && e.stack || e), false]);
  }

  console.log('\n==== RESULTS ====');
  let fails = 0;
  for (const [line, passed] of t) { console.log(line); if (!passed) fails++; }
  console.log('==== ' + (t.length - fails) + '/' + t.length + ' passed ====');
  if (errors.length) { console.log('window errors:', errors.slice(0, 5)); fails += errors.length; }
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
