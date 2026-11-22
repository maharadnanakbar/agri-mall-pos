// Functional tests for Code.gs (license server + admin panel v3).
// Run: node Code.test.js
// Stubs the Apps Script globals (SpreadsheetApp, DriveApp,
// PropertiesService, ContentService, HtmlService) in memory.
'use strict';
const fs = require('fs');
const vm = require('vm');

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; }
  else { failed++; console.log('FAIL:', name, extra === undefined ? '' : JSON.stringify(extra)); }
}

// ---------- in-memory Apps Script stubs ----------
const props = {};
const rows = []; // sheet rows; rows[0] = headers
const HEADERS = ['key', 'type', 'status', 'shopName', 'owner', 'phone', 'machineId', 'activatedAt', 'expiresAt', 'lastCheck', 'notes'];
rows.push(HEADERS.slice());
function makeSheet(store) {
  return {
    getDataRange() { return { getValues() { return store.map(r => r.slice()); } }; },
    appendRow(r) { store.push(r.slice()); },
    getRange(rowNum, col) {
      return { setValue(v) { store[rowNum - 1][col - 1] = v; } };
    },
    deleteRow(rowNum) { store.splice(rowNum - 1, 1); },
    setFrozenRows() {},
  };
}
const fakeSheet = makeSheet(rows);
const actRows = []; // Activity tab rows; actRows[0] = headers (once created)
let actCreated = false;
const fakeActSheet = makeSheet(actRows);
const fakeSS = {
  getSheetByName(name) {
    if (name === 'Licenses') return fakeSheet;
    if (name === 'Activity') return actCreated ? fakeActSheet : null;
    return null;
  },
  insertSheet(name) {
    if (name === 'Activity') { actCreated = true; return fakeActSheet; }
    return fakeSheet;
  },
};
const sandbox = {
  console,
  JSON, Math, Date, String, Number, Array, Object, Error, RegExp,
  SpreadsheetApp: {
    getActiveSpreadsheet() { return fakeSS; },
    open() { return fakeSS; },
    create() { return fakeSS; },
  },
  DriveApp: { getFilesByName() { return { hasNext() { return false; } }; } },
  PropertiesService: {
    getScriptProperties() {
      return {
        getProperty(k) { return props[k] === undefined ? null : props[k]; },
        setProperty(k, v) { props[k] = String(v); },
        deleteProperty(k) { delete props[k]; },
      };
    },
  },
  ContentService: {
    MimeType: { JSON: 'JSON' },
    createTextOutput(s) {
      return { _s: s, setMimeType() { return this; }, getContent() { return this._s; } };
    },
  },
  HtmlService: { createHtmlOutput() { return { setTitle() { return {}; } }; } },
};
vm.createContext(sandbox);
const codegs = fs.readFileSync(__dirname + '/Code.gs', 'utf8');
vm.runInContext(codegs, sandbox);

function post(body) {
  const out = sandbox.doPost({ postData: { contents: JSON.stringify(body) } });
  return JSON.parse(out.getContent());
}
function get(params) {
  const out = sandbox.doGet({ parameter: params || {} });
  return out && out.getContent ? JSON.parse(out.getContent()) : null;
}

// ---------- admin API flow ----------
check('state: passcode not set', post({ action: 'admin', op: 'state' }).passcodeSet === false);
check('setPasscode too short rejected', post({ action: 'admin', op: 'setPasscode', newPass: 'abc' }).ok === false);
check('setPasscode ok', post({ action: 'admin', op: 'setPasscode', newPass: 'test1234' }).ok === true);
check('state: passcode now set', post({ action: 'admin', op: 'state' }).passcodeSet === true);
check('setPasscode twice rejected', post({ action: 'admin', op: 'setPasscode', newPass: 'other99' }).ok === false);
check('login wrong rejected', post({ action: 'admin', op: 'login', passcode: 'nope' }).ok === false);
check('login right ok', post({ action: 'admin', op: 'login', passcode: 'test1234' }).ok === true);
check('list wrong pass rejected', post({ action: 'admin', op: 'list', passcode: 'nope' }).ok === false);
const list0 = post({ action: 'admin', op: 'list', passcode: 'test1234' });
check('list empty ok', list0.ok === true && list0.clients.length === 0);
check('issue without shop rejected', post({ action: 'admin', op: 'issue', passcode: 'test1234', data: { shopName: '' } }).ok === false);
const k1 = post({ action: 'admin', op: 'issue', passcode: 'test1234', data: { shopName: 'Test Shop', owner: 'Ali', phone: '03001234567', type: 'year', notes: '' } });
check('issue year ok', k1.ok === true && /^AMPOS-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(k1.key), k1);
const k2 = post({ action: 'admin', op: 'issue', passcode: 'test1234', data: { shopName: 'Life Shop', type: 'lifetime' } });
check('issue lifetime ok', k2.ok === true && k2.key !== k1.key, k2);
const list2 = post({ action: 'admin', op: 'list', passcode: 'test1234' });
check('list has 2 issued', list2.ok && list2.clients.length === 2 && list2.clients.every(c => c.status === 'issued'), list2);
check('unknown op rejected', post({ action: 'admin', op: 'bogus', passcode: 'test1234' }).ok === false);
check('unknown action rejected', post({ action: 'bogus' }).ok === false);

// ---------- license API still works ----------
const act = post({ action: 'activate', key: k1.key, machineId: 'PC-1' });
check('activate ok', act.ok === true && act.type === 'year' && act.expiresAt > Date.now(), act);
const chk = post({ action: 'check', key: k1.key, machineId: 'PC-1' });
check('check active ok', chk.ok === true && chk.status === 'active' && chk.daysLeft > 300, chk);
const chkOther = post({ action: 'check', key: k1.key, machineId: 'PC-2' });
check('check other PC rejected', chkOther.ok === false, chkOther);
const ext = post({ action: 'admin', op: 'extend', passcode: 'test1234', key: k1.key });
check('extend ok', ext.ok === true && ext.expiresAt > act.expiresAt, ext);
check('resetMachine ok', post({ action: 'admin', op: 'resetMachine', passcode: 'test1234', key: k1.key }).ok === true);
const chkAfterReset = post({ action: 'check', key: k1.key, machineId: 'PC-2' });
check('check after reset rebinds', chkAfterReset.ok === true, chkAfterReset);
check('revoke ok', post({ action: 'admin', op: 'revoke', passcode: 'test1234', key: k2.key }).ok === true);
check('activate revoked rejected', post({ action: 'activate', key: k2.key, machineId: 'PC-1' }).ok === false);
check('delete ok', post({ action: 'admin', op: 'delete', passcode: 'test1234', key: k2.key }).ok === true);
const list1 = post({ action: 'admin', op: 'list', passcode: 'test1234' });
check('list has 1 left', list1.ok && list1.clients.length === 1 && list1.clients[0].key === k1.key, list1);
check('changePasscode wrong old rejected', post({ action: 'admin', op: 'changePasscode', passcode: 'test1234', oldPass: 'nope', newPass: 'newpass99' }).ok === false);
check('changePasscode ok', post({ action: 'admin', op: 'changePasscode', passcode: 'test1234', oldPass: 'test1234', newPass: 'newpass99' }).ok === true);
check('login with new pass ok', post({ action: 'admin', op: 'login', passcode: 'newpass99' }).ok === true);
check('login with old pass rejected', post({ action: 'admin', op: 'login', passcode: 'test1234' }).ok === false);
const ping = get({ action: 'ping' });
check('ping ok', ping && ping.ok === true && ping.service === 'agri-mall-pos-license', ping);

// ---------- v3: settings (revenue prices) ----------
const set0 = post({ action: 'admin', op: 'getSettings', passcode: 'newpass99' });
check('getSettings default nulls', set0.ok === true && set0.settings.priceYear === null && set0.settings.priceLifetime === null, set0);
check('getSettings wrong pass rejected', post({ action: 'admin', op: 'getSettings', passcode: 'nope' }).ok === false);
check('saveSettings wrong pass rejected', post({ action: 'admin', op: 'saveSettings', passcode: 'nope', data: { priceYear: 1 } }).ok === false);
check('saveSettings negative rejected', post({ action: 'admin', op: 'saveSettings', passcode: 'newpass99', data: { priceYear: -5 } }).ok === false);
check('saveSettings bad string rejected', post({ action: 'admin', op: 'saveSettings', passcode: 'newpass99', data: { priceYear: 'abc' } }).ok === false);
const set1 = post({ action: 'admin', op: 'saveSettings', passcode: 'newpass99', data: { priceYear: 25000, priceLifetime: '50000' } });
check('saveSettings ok, string coerced', set1.ok === true && set1.settings.priceYear === 25000 && set1.settings.priceLifetime === 50000, set1);
const set2 = post({ action: 'admin', op: 'getSettings', passcode: 'newpass99' });
check('getSettings round-trip', set2.ok === true && set2.settings.priceYear === 25000 && set2.settings.priceLifetime === 50000, set2);
const set3 = post({ action: 'admin', op: 'saveSettings', passcode: 'newpass99', data: { priceYear: '', priceLifetime: null } });
check('saveSettings clears to null', set3.ok === true && set3.settings.priceYear === null && set3.settings.priceLifetime === null, set3);

// ---------- v3: activity feed ----------
// Earlier flow logged 7 events: issue x2, activate, extend, pc-reset, revoke, delete.
const act0 = post({ action: 'admin', op: 'activity', passcode: 'newpass99' });
check('activity wrong pass rejected', post({ action: 'admin', op: 'activity', passcode: 'nope' }).ok === false);
check('activity has 7 rows from earlier ops', act0.ok === true && act0.activity.length === 7, act0);
check('activity newest first', act0.activity[0].action === 'deleted' && act0.activity[act0.activity.length - 1].action === 'issued', act0);
check('activity tab auto-created with headers', actCreated === true && actRows[0].join(',') === 'time,action,shopName,key,detail', actRows[0]);
const k3 = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Activity Shop', type: 'year' } });
check('issue for activity ok', k3.ok === true, k3);
const act1 = post({ action: 'admin', op: 'activity', passcode: 'newpass99' });
check('activity logs issue newest', act1.activity[0].action === 'issued' && act1.activity[0].shopName === 'Activity Shop' && act1.activity[0].key === k3.key, act1);
const act3 = post({ action: 'activate', key: k3.key, machineId: 'PC-9' });
check('activate for activity ok', act3.ok === true, act3);
const act2 = post({ action: 'admin', op: 'activity', passcode: 'newpass99' });
check('activity logs activation newest first', act2.activity[0].action === 'activated' && act2.activity[1].action === 'issued', act2);

// ---------- panel HTML / client script ----------
const html = sandbox.PANEL_HTML;
check('panel has loading div', html.includes('id="login-loading"'));
check('panel has error div + retry', html.includes('id="login-error"') && html.includes('Dobara koshish karein'));
check('panel has API_URL (exec)', html.includes('script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec'));
check('panel has fetch transport', html.includes("fetch(API_URL, { method: 'POST'"));
check('panel has 15s timeout', html.includes('}, 15000);'));
check('panel has no google.script.run calls', !html.includes('google.script.run'));
check('panel keeps dashboard', html.includes('id="kpi-row"') && html.includes('id="alerts-list"') && html.includes('id="remind-list"'));
check('panel keeps key form', html.includes('id="f-shop"') && html.includes('onclick="issueKey()"'));
const sm = html.match(/<script>\n([\s\S]*?)\n<\/script>/);
check('panel script block extracted', !!sm);
let syntaxOk = false;
try { new Function(sm[1]); syntaxOk = true; } catch (e) { console.log('panel script syntax error:', e.message); }
check('panel client script syntax OK', syntaxOk);
// template literal safety: raw source must not contain backtick/${ inside PANEL_HTML
const startMark = 'var PANEL_HTML = `';
const start = codegs.indexOf(startMark) + startMark.length;
const end = codegs.indexOf('`;', start);
const rawTpl = codegs.slice(start, end);
check('template literal has no backtick/${', !rawTpl.includes('`') && !rawTpl.includes('${'));

// ---------- v2.1 paste-proof regression tests ----------
// 20 Nov 2026: Apps Script editor paste strips backslashes from the code,
// which broke the panel script (loading stuck forever) and blanks comment
// lines. The panel must survive that: no backslashes anywhere in the file.
check('panel HTML has no backslash', !html.includes('\\'));
check('whole Code.gs has no backslash', !codegs.includes('\\'));
check('panel uses data-act delegation', html.includes('data-act="waReminder"') && html.includes('data-act="deleteKey"') && html.includes("addEventListener('click', onPanelClick)"));
check('panel has no escaped-quote onclick', !html.includes("\\'"));
check('waNum uses digit-filter loop, no regex', sm[1].includes("if (ch >= '0' && ch <= '9')"));

// ---------- v3 panel additions ----------
check('panel has settings card', html.includes('id="s-year"') && html.includes('id="s-life"') && html.includes('onclick="saveSettings()"'));
check('panel has activity card', html.includes('id="activity-list"'));
check('panel has renewals timeline card', html.includes('id="renewals-list"'));
check('panel has client filters', html.includes('id="f-status"') && html.includes('id="f-type-filter"'));
check('panel has CSV download button', html.includes('onclick="downloadCSV()"'));
check('panel has revenue KPI', sm[1].includes('Projected Revenue (Active)'));
check('panel has no hardcoded price', !/25000|30000|50000/.test(html));
check('panel script has v3 functions', ['buildCSV', 'csvCell', 'renderRenewals', 'renderActivity', 'saveSettings', 'fmtRs', 'downloadCSV', 'filteredClients'].every(f => sm[1].includes('function ' + f)));
check('panel script has no backslash (v3 code included)', !sm[1].includes('\\'));

// ---------- v1.2.0 panel polish + additions ----------
check('panel has branded header bar', html.includes('class="topbar"') && html.includes('LICENSE ADMIN'));
check('panel has logo in header', html.includes('data:image/png;base64'));
check('panel has top nav', html.includes('class="topnav"') && html.includes('href="#sec-dashboard"') && html.includes('href="#sec-clients"') && html.includes('href="#sec-settings"') && html.includes('href="#activity-card"'));
check('panel has change-passcode UI', html.includes('id="cp-old"') && html.includes('id="cp-new"') && html.includes('onclick="changePassForm()"'));
check('panel has revenue chart container', html.includes('id="chart-revenue"'));
check('panel has client detail modal', html.includes('id="detail-modal"') && html.includes('id="detail-body"') && html.includes('onclick="closeDetail()"'));
check('panel has activity CSV export', html.includes('onclick="downloadActivityCSV()"'));
check('panel script has v1.2.0 functions', ['revenueBuckets', 'svgRevBars', 'renderRevenue', 'showDetail', 'closeDetail', 'changePassForm', 'buildActivityCSV', 'downloadActivityCSV'].every(f => sm[1].includes('function ' + f)));
check('panel KPI cards have icons', sm[1].includes('class="ic"'));
check('panel rows open detail view', sm[1].includes('data-act="showDetail"'));
check('panel keeps all v3 sections', html.includes('id="kpi-row"') && html.includes('id="renewals-list"') && html.includes('id="activity-list"') && html.includes('id="s-year"') && html.includes('id="f-status"'));

// ---------- panel init() DOM smoke test ----------
// Fake DOM + fetch stub: init() must show the passcode-setup form when
// the server says no passcode is set yet.
(async function panelInitTest(){
  function fakeEl(){
    const cls = new Set(['hidden']);
    return {
      classList: { add(c){ cls.add(c); }, remove(c){ cls.delete(c); }, contains(c){ return cls.has(c); } },
      _cls: cls, textContent: '', innerHTML: '', value: '',
      focus(){}, getAttribute(){ return null; },
    };
  }
  const els = {};
  ['login-first','login-normal','login-error','login-loading','login-msg','login-error-text','pass','np1','np2'].forEach(id => { els[id] = fakeEl(); });
  els['login-loading']._cls.delete('hidden'); // loading starts visible, as in the HTML
  const listeners = {};
  const domSandbox = {
    console, JSON, Math, Date, String, Number, Array, Object, Error, RegExp,
    setTimeout, clearTimeout,
    document: {
      getElementById(id){ if (!els[id]) els[id] = fakeEl(); return els[id]; },
      addEventListener(type, fn){ listeners[type] = fn; },
    },
    navigator: {},
    alert(){}, confirm(){ return false; }, prompt(){ return null; },
    fetch(){ return Promise.resolve({ json(){ return Promise.resolve({ passcodeSet: false }); } }); },
  };
  domSandbox.window = domSandbox;
  vm.createContext(domSandbox);
  try {
    vm.runInContext(sm[1], domSandbox);
  } catch (e) {
    check('panel init runs without throwing', false, e.message);
    finish(); return;
  }
  check('panel init runs without throwing', true);
  check('panel registers click delegation', typeof listeners.click === 'function');
  await new Promise(r => setTimeout(r, 50));
  check('init shows passcode-setup form (passcodeSet=false)', !els['login-first']._cls.has('hidden'));
  check('init hides loading after state', els['login-loading']._cls.has('hidden'));
  check('init keeps login form hidden (passcodeSet=false)', els['login-normal']._cls.has('hidden'));
  // v3: CSV builder + revenue + filters (run inside the panel vm context)
  const csv = domSandbox.buildCSV([
    { shopName: 'Ahmed, Agro', owner: 'Ali "Boss" Khan', phone: '03001234567', key: 'AMPOS-AAAA-BBBB-CCCC-DDDD', type: 'year', status: 'active', activatedAt: Date.UTC(2026, 0, 15), expiresAt: Date.UTC(2027, 0, 15), daysLeft: 365 },
    { shopName: 'Simple Shop', owner: '', phone: '', key: 'AMPOS-EEEE-FFFF-GGGG-HHHH', type: 'lifetime', status: 'issued', activatedAt: null, expiresAt: null, daysLeft: null },
  ]);
  const csvLines = csv.split('\n');
  check('CSV header correct', csvLines[0] === 'Shop,Owner,Phone,Key,Type,Status,Activated,Expiry,Days Left', csvLines[0]);
  check('CSV quotes field with comma', csv.includes('"Ahmed, Agro"'), csv);
  check('CSV doubles inner quotes', csv.includes('"Ali ""Boss"" Khan"'), csv);
  check('CSV has header + 2 rows', csvLines.length === 3, csvLines.length);
  check('CSV active row has type/status', csvLines[1].indexOf(',1-Year,active,') >= 0, csvLines[1]);
  check('CSV lifetime row has empty dates', csvLines[2].indexOf('Lifetime,issued,,,') >= 0, csvLines[2]);
  check('fmtRs formats thousands', domSandbox.fmtRs(1234567) === 'Rs 1,234,567', domSandbox.fmtRs(1234567));
  domSandbox.SETTINGS = { priceYear: 1000, priceLifetime: 2000 };
  check('revenueText sums active prices', domSandbox.revenueText({ actYear: 2, actLife: 1 }) === 'Rs 4,000');
  domSandbox.SETTINGS = { priceYear: null, priceLifetime: null };
  check('revenueText unset shows dash', domSandbox.revenueText({ actYear: 2, actLife: 1 }) === '—');
  domSandbox.CLIENTS = [
    { shopName: 'Shop A', owner: '', phone: '', key: 'K1', type: 'year', status: 'active' },
    { shopName: 'Shop B', owner: '', phone: '', key: 'K2', type: 'lifetime', status: 'issued' },
  ];
  check('filteredClients no filter returns all', domSandbox.filteredClients().length === 2);
  els['f-status'].value = 'active';
  check('filteredClients status filter', domSandbox.filteredClients().length === 1 && domSandbox.filteredClients()[0].key === 'K1');
  els['f-status'].value = '';
  els['f-type-filter'].value = 'lifetime';
  check('filteredClients type filter', domSandbox.filteredClients().length === 1 && domSandbox.filteredClients()[0].key === 'K2');
  // v1.2.0: activity CSV builder
  domSandbox.ACTIVITY = [
    { time: Date.UTC(2026, 0, 15, 10, 30), action: 'issued', shopName: 'Ahmed, Agro', key: 'AMPOS-AAAA-BBBB-CCCC-DDDD', detail: '1-Year' },
    { time: Date.UTC(2026, 0, 16, 11, 0), action: 'activated', shopName: 'Simple Shop', key: 'AMPOS-EEEE-FFFF-GGGG-HHHH', detail: '' },
  ];
  const acsv = domSandbox.buildActivityCSV();
  check('activity CSV header correct', acsv.split('\n')[0] === 'Time,Action,Shop,Key,Detail', acsv.split('\n')[0]);
  check('activity CSV quotes comma field', acsv.includes('"Ahmed, Agro"'), acsv);
  check('activity CSV has header + 2 rows', acsv.split('\n').length === 3, acsv.split('\n').length);
  // v1.2.0: revenue buckets (only active counted)
  domSandbox.SETTINGS = { priceYear: 7000, priceLifetime: 25000 };
  const nowM = new Date();
  domSandbox.CLIENTS = [
    { shopName: 'A', key: 'K1', type: 'year', status: 'active', activatedAt: Date.UTC(nowM.getFullYear(), nowM.getMonth(), 5) },
    { shopName: 'B', key: 'K2', type: 'lifetime', status: 'active', activatedAt: Date.UTC(nowM.getFullYear(), nowM.getMonth(), 6) },
    { shopName: 'C', key: 'K3', type: 'year', status: 'issued', activatedAt: Date.UTC(nowM.getFullYear(), nowM.getMonth(), 7) },
  ];
  const rb = domSandbox.revenueBuckets();
  const thisMonth = rb[rb.length - 1];
  check('revenueBuckets sums active only', thisMonth.rev === 32000, thisMonth);
  domSandbox.SETTINGS = { priceYear: null, priceLifetime: null };
  check('revenueBuckets null when prices unset', domSandbox.revenueBuckets() === null);
  // v1.2.0: client detail view
  domSandbox.CLIENTS = [
    { shopName: 'Detail Shop', owner: 'Ali', phone: '03001234567', key: 'AMPOS-DETA-IL00-0000', type: 'year', status: 'active', activatedAt: Date.UTC(2026, 0, 10), expiresAt: Date.UTC(2027, 0, 10), lastCheck: Date.UTC(2026, 0, 20), daysLeft: 300, notes: 'Paid', machineId: 'm-test-123' },
  ];
  domSandbox.ACTIVITY = [
    { time: Date.UTC(2026, 0, 10), action: 'activated', shopName: 'Detail Shop', key: 'AMPOS-DETA-IL00-0000', detail: '' },
    { time: Date.UTC(2026, 0, 9), action: 'issued', shopName: 'Other Shop', key: 'AMPOS-OTHE-R000-0000', detail: '' },
  ];
  domSandbox.showDetail('AMPOS-DETA-IL00-0000');
  check('showDetail shows client fields', els['detail-body'].innerHTML.includes('AMPOS-DETA-IL00-0000') && els['detail-body'].innerHTML.includes('m-test-123') && els['detail-body'].innerHTML.includes('Detail Shop'));
  check('showDetail filters activity by key', els['detail-body'].innerHTML.includes('license activate hui') && !els['detail-body'].innerHTML.includes('Other Shop'));
  check('showDetail opens modal', !els['detail-modal']._cls.has('hidden'));
  domSandbox.closeDetail();
  check('closeDetail hides modal', els['detail-modal']._cls.has('hidden'));
  domSandbox.showDetail('AMPOS-NOPE-0000-0000');
  check('showDetail unknown key does nothing', els['detail-modal']._cls.has('hidden'));
  // v1.2.0: change-passcode form validation (no server round-trip)
  domSandbox.document.getElementById('cp-old'); domSandbox.document.getElementById('cp-new'); domSandbox.document.getElementById('cp-msg');
  els['cp-old'].value = ''; els['cp-new'].value = '';
  domSandbox.changePassForm();
  check('changePassForm needs both fields', els['cp-msg'].textContent === 'Dono passcode likhein.');
  els['cp-old'].value = 'oldpass'; els['cp-new'].value = 'abc';
  domSandbox.changePassForm();
  check('changePassForm rejects short new passcode', els['cp-msg'].textContent === 'Naya passcode kam az kam 4 harf ka ho.');
  finish();
})();

function finish(){
  console.log(passed + '/' + (passed + failed) + ' tests pass');
  if (failed) process.exit(1);
}
