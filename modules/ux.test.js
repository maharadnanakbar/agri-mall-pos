/* Headless DOM tests for modules/ux.js (WS5 — UX, Help & Backup).
   Style mirrors test-frontend.js (jsdom, ok(name, cond, extra)).
   Loads pos-base.html, evals ux.js into the window (as the integrator
   inlines it), logs in as admin, seeds fake fixtures, then verifies:
   guide search + view->article mapping, theme apply/persist, demo
   load/wipe/no-duplicates, registers (letterhead + category filter),
   accounts/suppliers filters, Drive backup (web path).
   Run: NODE_PATH=/tmp/ux-test/node_modules node modules/ux.test.js
   (jsdom lives in /tmp/ux-test — see ux.INTEGRATION.md "Tests".) */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'pos-base.html'), 'utf-8');
const uxSrc = fs.readFileSync(path.join(__dirname, 'ux.js'), 'utf-8');
const errors = [];

const dom = new JSDOM(html, {
  url: 'file://' + path.join(__dirname, '..', 'pos-base.html'),
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  beforeParse(window) {
    window.addEventListener('error', e => errors.push('window.onerror: ' + e.message));
    if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
    if (!window.requestAnimationFrame) window.requestAnimationFrame = cb => setTimeout(cb, 16);
    if (!window.fetch) window.fetch = () => Promise.reject(new Error('offline-test'));
  }
});

const { window } = dom;
const DBget = () => window.eval('typeof DB!=="undefined" ? DB : null');
const W = expr => window.eval(expr);

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
const iso = d => d.toISOString().slice(0, 10);
const today = iso(new Date());
const oldDate = iso(new Date(Date.now() - 40 * 86400000));
const monthStart = today.slice(0, 8) + '01';

(async () => {
  await wait(2500); // let scripts + login/db init settle

  const t = [];
  const ok = (name, cond, extra) => { t.push([(cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''), !!cond]); };

  try {
    const doc = window.document;
    ok('DB loaded', !!DBget());
    ok('clean seed: 0 sales in DB', DBget() && DBget().sales.length === 0);

    // inline ux.js the way the integrator will (appended to main script)
    window.eval(uxSrc);
    ok('ux module loaded (ux_vGuide exists)', typeof window.ux_vGuide === 'function');
    ok('ux module loaded (ux_loadDemoData exists)', typeof window.ux_loadDemoData === 'function');
    ok('ux module loaded (ux_applyTheme exists)', typeof window.ux_applyTheme === 'function');

    // log in as admin
    doc.getElementById('login-name').value = 'Shop Owner';
    doc.getElementById('login-pin').value = '1234';
    window.doLogin();
    await wait(400);
    ok('admin login sets session', W('session && session.role') === 'admin');

    // ---- fixtures (obviously fake) ----
    window.eval(`
      DB.settings.shopName = 'Test Shop'; DB.settings.address = 'Test Address';
      DB.settings.phones = '0300-0000000'; DB.settings.dealerLicence = 'LIC-TEST-123';
      DB.products.push({id:'prd-pest',name:'Test Pesticide Alpha',sku:'T-1',category:'Pesticide',manufacturer:'',unit:'bottle',cost:500,price:800,stock:20,batches:[{id:'b1',qty:20,origQty:20,cost:500,date:'${today}',ref:'purchase Test Supplier',expiry:'2027-06-30',batchNo:'B-ALPHA',mfg:''}],alertQty:5,active:true,ts:Date.now()});
      DB.products.push({id:'prd-pest-exp',name:'Test Pesticide Expired',sku:'T-2',category:'Pesticide',manufacturer:'',unit:'bottle',cost:100,price:200,stock:5,batches:[{id:'b2',qty:5,origQty:5,cost:100,date:'2020-01-01',ref:'purchase Test Supplier',expiry:'2020-01-01',batchNo:'B-OLD',mfg:''}],alertQty:5,active:true,ts:Date.now()});
      DB.products.push({id:'prd-pest-dmg',name:'Test Pesticide Damaged',sku:'T-3',category:'Pesticide',manufacturer:'',unit:'bottle',cost:300,price:500,stock:3,batches:[{id:'b3',qty:3,origQty:3,cost:300,date:'${today}',ref:'damaged in transit',expiry:'',batchNo:'B-DMG',mfg:''}],alertQty:5,active:true,ts:Date.now()});
      DB.products.push({id:'prd-seed',name:'Test Wheat Seed',sku:'T-4',category:'Seed',manufacturer:'',unit:'kg',cost:140,price:180,stock:50,batches:[{id:'b4',qty:50,origQty:50,cost:140,date:'${today}',ref:'purchase Test Supplier',expiry:'2027-12-31',batchNo:'B-SEED',mfg:''}],alertQty:5,active:true,ts:Date.now()});
      DB.products.push({id:'prd-fert',name:'Test Urea',sku:'T-5',category:'Fertilizer',manufacturer:'',unit:'bag',cost:3800,price:4200,stock:10,batches:[{id:'b5',qty:10,origQty:10,cost:3800,date:'${today}',ref:'purchase Test Supplier',expiry:'',batchNo:'B-UREA',mfg:''}],alertQty:5,active:true,ts:Date.now()});
      DB.customers.push({id:'cus-a',name:'Test Customer A',phone:'0300-1111111',village:'Village X',accType:'regular',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:0,openingDir:'owed',ts:Date.now()});
      DB.customers.push({id:'cus-b',name:'Test Customer B',phone:'0300-2222222',village:'Village X',accType:'credit',ledgerType:'season',creditLimit:50000,markupRate:0,seasonCloses:[],opening:0,openingDir:'owed',ts:Date.now()});
      DB.customers.push({id:'cus-c',name:'Test Customer C',phone:'0300-3333333',village:'Village Y',accType:'credit',ledgerType:'regular',creditLimit:0,markupRate:0,seasonCloses:[],opening:0,openingDir:'owed',ts:Date.now()});
      DB.suppliers.push({id:'sup-a',name:'Test Supplier A',phone:'0300-4444444',village:'Village X',address:'',opening:5000,openingDir:'owed',notes:'',ts:Date.now()});
      DB.suppliers.push({id:'sup-b',name:'Test Supplier B',phone:'0300-5555555',village:'Village Y',address:'',opening:1000,openingDir:'advance',notes:'',ts:Date.now()});
      DB.sales.push({id:'sale-1',no:'INV-TEST-0001',date:'${today}',ts:Date.now(),customerId:'cus-a',customerName:'Test Customer A',walkin:false,walkinPhone:'',items:[{pid:'prd-pest',name:'Test Pesticide Alpha',qty:2,unit:'bottle',rate:800,cost:500,amount:1600,batches:[{bid:'b1',qty:2}]},{pid:'prd-seed',name:'Test Wheat Seed',qty:5,unit:'kg',rate:180,cost:140,amount:900,batches:[{bid:'b4',qty:5}]}],subtotal:2500,discount:0,discPct:0,total:2500,paid:2500,due:0,cashPaid:2500,method:'cash',by:'admin',cashier:'Shop Owner'});
      DB.sales.push({id:'sale-2',no:'INV-TEST-0002',date:'${oldDate}',ts:Date.now(),customerId:'cus-a',customerName:'Test Customer A',walkin:false,walkinPhone:'',items:[{pid:'prd-seed',name:'Test Wheat Seed',qty:10,unit:'kg',rate:180,cost:140,amount:1800,batches:[]}],subtotal:1800,discount:0,discPct:0,total:1800,paid:1800,due:0,cashPaid:1800,method:'cash',by:'admin',cashier:'Shop Owner'});
      DB.sales.push({id:'sale-3',no:'INV-TEST-0003',date:'${today}',ts:Date.now(),customerId:null,customerName:'Walk-in',walkin:true,walkinPhone:'',items:[{pid:'prd-fert',name:'Test Urea',qty:1,unit:'bag',rate:4200,cost:3800,amount:4200,batches:[]}],subtotal:4200,discount:0,discPct:0,total:4200,paid:4200,due:0,cashPaid:4200,method:'cash',by:'admin',cashier:'Shop Owner'});
    `);

    // ==== 1. Guide search + view mapping ====
    const gBackup = window.ux_guideSearchResults('backup');
    ok('guide search "backup" finds backup article', gBackup.some(a => a.id === 'backup'), 'found: ' + gBackup.map(a => a.id).join(','));
    const gSale = window.ux_guideSearchResults('sale');
    ok('guide search "sale" finds sale article', gSale.some(a => a.id === 'sale'));
    ok('guide search gibberish finds nothing', window.ux_guideSearchResults('zzzqqqx').length === 0);
    ok('guide empty search returns all articles (>=8)', window.ux_guideSearchResults('').length >= 8, 'count=' + window.ux_guideSearchResults('').length);
    ok('help map: settings -> backup', window.ux_helpArticleFor('settings') === 'backup');
    ok('help map: accounts -> account', window.ux_helpArticleFor('accounts') === 'account');
    ok('help map: registers -> registers', window.ux_helpArticleFor('registers') === 'registers');
    ok('help map: unknown view -> start', window.ux_helpArticleFor('no-such-view') === 'start');
    window.ux_openHelp('backup');
    ok('ux_openHelp shows the backup article', window.ux_vGuide().indexOf('Backup kaise lein') >= 0);
    window.ux_guideSelect('');
    ok('guide list renders article titles', window.ux_vGuide().indexOf('User Guide') >= 0 && window.ux_vGuide().indexOf('Sale / Bill kaise banayein') >= 0);

    // ==== 2. Theme apply + persist ====
    window.ux_setTheme('blue');
    await wait(100);
    ok('theme blue applies --green', doc.documentElement.style.getPropertyValue('--green').trim() === '#1e40af', doc.documentElement.style.getPropertyValue('--green'));
    ok('theme blue persists in settings', DBget().settings.theme && DBget().settings.theme.preset === 'blue');
    ok('theme blue sets sidebar var --green-d', doc.documentElement.style.getPropertyValue('--green-d').trim() === '#1e3a8a');
    window.ux_setTheme('custom', '#123456', '#654321');
    await wait(100);
    ok('custom theme applies primary', doc.documentElement.style.getPropertyValue('--green').trim() === '#123456');
    ok('custom theme applies accent', doc.documentElement.style.getPropertyValue('--amber').trim() === '#654321');
    doc.documentElement.style.cssText = ''; // simulate fresh page load
    window.ux_applyTheme();
    ok('theme re-applies from settings after reload', doc.documentElement.style.getPropertyValue('--green').trim() === '#123456');
    window.ux_setTheme('default');
    await wait(100);
    ok('theme default restores base green', doc.documentElement.style.getPropertyValue('--green').trim() === '#0e5c3f');
    ok('theme settings html has 4 presets + custom pickers',
      window.ux_themeSettingsHtml().indexOf('Deep Green') >= 0 && window.ux_themeSettingsHtml().indexOf('ux-c-primary') >= 0);

    // ==== 4. Registers ====
    const pestStock = window.ux_registerRows('pest-stock');
    ok('pesticide stock register includes pesticide',
      pestStock.rows.some(r => r.join(' ').indexOf('Test Pesticide Alpha') >= 0));
    ok('pesticide stock register excludes seed',
      !pestStock.rows.some(r => r.join(' ').indexOf('Test Wheat Seed') >= 0));
    const seedSale = window.ux_registerRows('seed-sale', monthStart, today);
    ok('seed sale register includes in-period seed sale',
      seedSale.rows.some(r => r.join(' ').indexOf('Test Wheat Seed') >= 0 && r.join(' ').indexOf('INV-TEST-0001') >= 0));
    ok('seed sale register excludes pesticide items',
      !seedSale.rows.some(r => r.join(' ').indexOf('Test Pesticide Alpha') >= 0));
    ok('seed sale register excludes out-of-period sale',
      !seedSale.rows.some(r => r.join(' ').indexOf('INV-TEST-0002') >= 0));
    ok('seed sale register total amount is 900', seedSale.totAmt === 900, 'totAmt=' + seedSale.totAmt);
    const fertSale = window.ux_registerRows('fert-sale', monthStart, today);
    ok('fertilizer sale register finds urea sale', fertSale.rows.length === 1 && fertSale.totAmt === 4200);
    const expReg = window.ux_registerRows('expired');
    ok('expired register includes expired batch',
      expReg.rows.some(r => r.join(' ').indexOf('Test Pesticide Expired') >= 0 && r.join(' ').indexOf('Expired') >= 0));
    ok('expired register includes damaged batch',
      expReg.rows.some(r => r.join(' ').indexOf('Test Pesticide Damaged') >= 0 && r.join(' ').indexOf('Damaged') >= 0));
    ok('expired register excludes valid stock',
      !expReg.rows.some(r => r.join(' ').indexOf('Test Pesticide Alpha') >= 0));
    const lh = window.ux_letterhead('Pesticide Stock Register', 'As on test');
    ok('letterhead has shop name + licence', lh.indexOf('Test Shop') >= 0 && lh.indexOf('LIC-TEST-123') >= 0);
    const regHtml = window.ux_vRegisters();
    ['Pesticide Stock Register', 'Pesticide Sale Register', 'Seed Stock Register', 'Seed Sale Register',
     'Fertilizer Stock Register', 'Fertilizer Sale Register', 'Expired / Damaged Stock Register']
      .forEach(name => ok('registers view lists: ' + name, regHtml.indexOf(name) >= 0));
    window.print = () => {}; // jsdom has no print
    window.ux_regPrint('pest-stock');
    const pa = doc.getElementById('print-area').innerHTML;
    ok('register print has letterhead + product', pa.indexOf('LIC-TEST-123') >= 0 && pa.indexOf('Test Pesticide Alpha') >= 0);

    // ==== 6. Accounts / suppliers filters ====
    ok('accounts filter: no filter shows all 3',
      window.ux_accFiltered(DBget().customers).length === 3);
    window.ux_accSetFilter('area', 'Village X');
    ok('accounts filter: area Village X narrows to 2',
      window.ux_accFiltered(DBget().customers).length === 2);
    window.ux_accSetFilter('type', 'credit');
    ok('accounts filter: area X + credit narrows to 1',
      window.ux_accFiltered(DBget().customers).length === 1 &&
      window.ux_accFiltered(DBget().customers)[0].id === 'cus-b');
    window.ux_accClearFilters();
    window.ux_accSetFilter('ledger', 'season');
    ok('accounts filter: season ledger narrows to 1',
      window.ux_accFiltered(DBget().customers).length === 1);
    window.ux_accClearFilters();
    ok('accounts filter: clear restores all 3',
      window.ux_accFiltered(DBget().customers).length === 3);
    const accRow = window.ux_accFilterRow();
    ok('accounts filter row shows area counts', accRow.indexOf('Village X (2)') >= 0 && accRow.indexOf('Village Y (1)') >= 0);
    ok('accounts filter row shows type counts', accRow.indexOf('Credit (2)') >= 0 && accRow.indexOf('Regular (1)') >= 0);
    ok('suppliers filter: area Village X narrows to 1',
      (() => { window.ux_supSetFilter('area', 'Village X'); return window.ux_supFiltered(DBget().suppliers).length === 1; })());
    window.ux_supClearFilters();
    ok('suppliers filter: balance due narrows to 1',
      (() => { window.ux_supSetFilter('bal', 'due'); return window.ux_supFiltered(DBget().suppliers).length === 1; })());
    ok('suppliers filter: balance advance narrows to 1',
      (() => { window.ux_supSetFilter('bal', 'advance'); return window.ux_supFiltered(DBget().suppliers).length === 1; })());
    window.ux_supClearFilters();
    const supRow = window.ux_supFilterRow();
    ok('suppliers filter row shows counts', supRow.indexOf('Village X (1)') >= 0 && supRow.indexOf('Dena hai (1)') >= 0);

    // ==== 3. Drive backup (web path) ====
    ok('drive backup without path returns false',
      (await window.ux_driveBackup()) === false && !DBget().settings.lastDriveAt);
    ok('drive settings html has path input + button',
      window.ux_driveSettingsHtml().indexOf('s-drivepath') >= 0 && window.ux_driveSettingsHtml().indexOf('Backup to Drive') >= 0);
    window.eval(`DB.settings.driveFolderPath = '/fake/Drive/POS Backups';`);
    const realDownload = window.download;
    window.download = () => true; // stub browser download in jsdom
    ok('drive backup with path succeeds on web', (await window.ux_driveBackup()) === true);
    ok('drive backup stamps lastDriveAt', !!DBget().settings.lastDriveAt);
    ok('drive status text shows last backup', window.ux_driveStatusText().indexOf('Aakhri Drive backup') >= 0);
    window.download = realDownload;
    window.eval(`DB.settings.driveFolderPath = ''; DB.settings.lastDriveAt = null;`);

    // ==== 5. Demo dataset (last — it mutates counts) ====
    const before = { p: DBget().products.length, c: DBget().customers.length, s: DBget().suppliers.length,
                     sa: DBget().sales.length, pu: DBget().purchases.length, pa: DBget().payments.length };
    ok('demo load succeeds', window.ux_loadDemoData() === true);
    ok('demo load creates 5 products', DBget().products.length === before.p + 5, 'got ' + DBget().products.length);
    ok('demo load creates 3 customers', DBget().customers.length === before.c + 3);
    ok('demo load creates 2 suppliers', DBget().suppliers.length === before.s + 2);
    ok('demo load creates 3 sales', DBget().sales.length === before.sa + 3);
    ok('demo load creates 2 purchases', DBget().purchases.length === before.pu + 2);
    ok('demo load creates 2 payments', DBget().payments.length === before.pa + 2);
    const dc = window.ux_demoCount();
    ok('demo counts are 5/3/2/3/2/2', dc.products === 5 && dc.customers === 3 && dc.suppliers === 2 &&
      dc.sales === 3 && dc.purchases === 2 && dc.payments === 2 && dc.total === 17, JSON.stringify(dc));
    ok('all demo records marked demo:true',
      ['products', 'customers', 'suppliers', 'sales', 'purchases', 'payments'].every(k =>
        DBget()[k].filter(r => r && (r.name || r.supplier || r.customerName || '') && String(r.name || r.supplier || r.customerName).indexOf('Demo ') === 0).every(r => r.demo === true)));
    ok('demo sale references a demo product', (() => {
      const s = DBget().sales.find(x => x && x.demo);
      return s && s.items.length && DBget().products.some(p => p.id === s.items[0].pid && p.demo);
    })());
    ok('double demo load is refused', window.ux_loadDemoData() === false);
    ok('double demo load creates no duplicates', window.ux_demoCount().total === 17);
    ok('demo settings html shows counts + wipe button',
      window.ux_demoSettingsHtml().indexOf('17 records') >= 0 && window.ux_demoSettingsHtml().indexOf('ux_wipeDemoData') >= 0);
    const demoProdId = DBget().products.find(p => p && p.demo).id;
    window.confirm = () => true; // jsdom has no confirm dialog
    ok('demo wipe succeeds', window.ux_wipeDemoData() === true);
    ok('demo wipe removes all demo records', window.ux_demoCount().total === 0);
    ok('demo wipe leaves fixtures untouched',
      DBget().products.length === before.p && DBget().customers.length === before.c &&
      DBget().sales.length === before.sa && DBget().products.some(p => p.id === 'prd-pest'));
    ok('demo wipe writes tombstones', DBget().deleted.some(d => d.id === demoProdId));
    ok('demo wipe with no demo data returns false', window.ux_wipeDemoData() === false);

  } catch (e) {
    t.push(['FAIL exception: ' + (e && e.stack || e), false]);
  }

  console.log('\n==== UX RESULTS ====');
  let fails = 0;
  for (const [line, passed] of t) { console.log(line); if (!passed) fails++; }
  console.log('==== ' + (t.length - fails) + '/' + t.length + ' passed ====');
  if (errors.length) { console.log('window errors:', errors.slice(0, 5)); fails += errors.length; }
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
