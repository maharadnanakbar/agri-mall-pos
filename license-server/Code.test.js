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
  function ensure(r, c) {
    while (store.length < r) store.push([]);
    while (store[r - 1].length < c) store[r - 1].push('');
  }
  function rangeObj(r0, c0, nR, nC) {
    return {
      getValues() {
        const out = [];
        for (let i = 0; i < nR; i++) {
          const row = [];
          for (let j = 0; j < nC; j++) {
            const sr = store[r0 - 1 + i];
            row.push(sr && sr[c0 - 1 + j] !== undefined ? sr[c0 - 1 + j] : '');
          }
          out.push(row);
        }
        return out;
      },
      setValues(vals) {
        store._calls = store._calls || [];
        store._calls.push('setValues');
        for (let i = 0; i < vals.length; i++) {
          for (let j = 0; j < vals[i].length; j++) {
            ensure(r0 + i, c0 + j);
            store[r0 - 1 + i][c0 - 1 + j] = vals[i][j];
          }
        }
        return this;
      },
      setValue(v) { ensure(r0, c0); store[r0 - 1][c0 - 1] = v; return this; },
      setNumberFormat(fmt) {
        store._calls = store._calls || [];
        store._calls.push('fmt:' + fmt);
        return this;
      },
      clearContent() {
        for (let i = 0; i < nR; i++) {
          const sr = store[r0 - 1 + i];
          if (!sr) continue;
          for (let j = 0; j < nC; j++) {
            if (c0 - 1 + j < sr.length) sr[c0 - 1 + j] = '';
          }
        }
        return this;
      },
      setFontWeight() { return this; },
      setBackground() { return this; },
      setFontColor() { return this; },
    };
  }
  return {
    _store: store,
    getDataRange() { return { getValues() { return store.map(r => r.slice()); } }; },
    appendRow(r) { store.push(r.slice()); },
    getRange(rowNum, col, numRows, numCols) {
      if (numRows === undefined) return rangeObj(rowNum, col, 1, 1);
      return rangeObj(rowNum, col, numRows, numCols);
    },
    deleteRow(rowNum) { store.splice(rowNum - 1, 1); },
    clear() { store.length = 0; },
    getLastRow() {
      for (let i = store.length - 1; i >= 0; i--) {
        if (store[i].some(v => v !== '' && v !== undefined && v !== null)) return i + 1;
      }
      return 0;
    },
    getMaxRows() { return 1000; },
    setFrozenRows() {},
    setColumnWidth() {},
  };
}
const fakeSheet = makeSheet(rows);
const actRows = []; // Activity tab rows; actRows[0] = headers (once created)
let actCreated = false;
const fakeActSheet = makeSheet(actRows);
function makeFakeSS(id) {
  const tabs = {};
  const ss = {
    _id: id,
    _tabs: tabs,
    getId() { return id; },
    getUrl() { return 'https://docs.google.com/spreadsheets/d/' + id + '/edit'; },
    getSheetByName(name) {
      if (name === 'Activity' && !actCreated) return null;
      return tabs[name] ? tabs[name].sheet : null;
    },
    insertSheet(name) {
      if (name === 'Activity') actCreated = true;
      if (tabs[name]) return tabs[name].sheet;
      const store = [];
      const sheet = makeSheet(store);
      tabs[name] = { sheet, store };
      return sheet;
    },
    getSheets() { return Object.keys(tabs).map(k => tabs[k].sheet); },
    _tabStore(name) { return tabs[name] ? tabs[name].store : null; },
  };
  return ss;
}
const fakeSS = makeFakeSS('license-ss-id');
fakeSS._tabs['Licenses'] = { sheet: fakeSheet, store: rows };
fakeSS._tabs['Activity'] = { sheet: fakeActSheet, store: actRows };
const createdSS = {}; // id -> fake spreadsheet (shop sync spreadsheets)
let ssCounter = 0;
const folders = {};
function fakeFolder(name) {
  return { _name: name, getName() { return name; }, addFile() {} };
}
const sandbox = {
  console,
  JSON, Math, Date, String, Number, Array, Object, Error, RegExp,
  SpreadsheetApp: {
    getActiveSpreadsheet() { return fakeSS; },
    open() { return fakeSS; },
    create(name) {
      ssCounter++;
      const id = 'sync-ss-' + ssCounter;
      const ss = makeFakeSS(id);
      createdSS[id] = ss;
      return ss;
    },
    openById(id) {
      if (createdSS[id]) return createdSS[id];
      throw new Error('Spreadsheet not found: ' + id);
    },
  },
  DriveApp: {
    getFilesByName() { return { hasNext() { return false; } }; },
    getFoldersByName(name) {
      const f = folders[name] || null;
      let taken = false;
      return {
        hasNext() { return !!f && !taken; },
        next() { taken = true; return f; },
      };
    },
    createFolder(name) { const f = fakeFolder(name); folders[name] = f; return f; },
    getFileById(id) { return { _id: id, getId() { return id; } }; },
    getRootFolder() { return { removeFile() {} }; },
  },
  LockService: {
    getScriptLock() {
      return { waitLock() {}, tryLock() { return true; }, releaseLock() {}, hasLock() { return true; } };
    },
  },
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
  HtmlService: { createHtmlOutput(html) { return { _html: html, setTitle() { return this; }, getContent() { return this._html; } }; } },
  ScriptApp: { getService() { return { getUrl() { return 'https://script.google.com/macros/s/TEST-LIVE-URL/exec'; } }; } },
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
check('check second PC binds slot 2', chkOther.ok === true, chkOther);
const chkThird = post({ action: 'check', key: k1.key, machineId: 'PC-3' });
check('check third PC rejected (2-device limit)', chkThird.ok === false, chkThird);

// v1.3.1: checksum validated server-side, before sheet lookup
const badKey = k1.key.slice(0, -1) + (k1.key.slice(-1) === 'A' ? 'B' : 'A');
check('tampered key checksum differs from issued key', badKey !== k1.key);
const actBad = post({ action: 'activate', key: badKey, machineId: 'PC-1' });
check('activate rejects bad checksum', actBad.ok === false && /checksum/i.test(actBad.error || ''), actBad);
const chkBad = post({ action: 'check', key: badKey, machineId: 'PC-1' });
check('check rejects bad checksum', chkBad.ok === false && /checksum/i.test(chkBad.error || ''), chkBad);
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

// ---------- v1.3.10: PC / Mobile alag reset ----------
const kDev = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Device Shop', type: 'lifetime' } });
check('device shop issued', kDev.ok === true, kDev);
check('activate PC typed', post({ action: 'activate', key: kDev.key, machineId: 'm-pc-1', deviceType: 'pc' }).ok === true);
check('activate Mobile typed', post({ action: 'activate', key: kDev.key, machineId: 'm-mob-1', deviceType: 'mobile' }).ok === true);
const devList = post({ action: 'admin', op: 'list', passcode: 'newpass99' }).clients.find(c => c.key === kDev.key);
check('list devices pc+mobile typed', devList.devices.length === 2 && devList.devices[0].type === 'pc' && devList.devices[1].type === 'mobile', devList.devices);
check('list devices lastSeen hai', devList.devices.every(d => d.lastSeen > 0), devList.devices);
const secondPc = post({ action: 'activate', key: kDev.key, machineId: 'm-pc-2', deviceType: 'pc' });
check('dusra PC limit error', secondPc.ok === false && /PC pehle se active/.test(secondPc.error || ''), secondPc);
const secondMob = post({ action: 'check', key: kDev.key, machineId: 'm-mob-2', deviceType: 'mobile' });
check('dusra Mobile limit error', secondMob.ok === false && /Mobile pehle se active/.test(secondMob.error || ''), secondMob);
// PC reset: mobile barkarar
const rstPc = post({ action: 'admin', op: 'resetMachine', passcode: 'newpass99', key: kDev.key, device: 'pc' });
check('PC reset ok, 1 removed 1 remaining', rstPc.ok === true && rstPc.removed === 1 && rstPc.remaining === 1, rstPc);
check('PC reset ke baad mobile check chalta hai', post({ action: 'check', key: kDev.key, machineId: 'm-mob-1', deviceType: 'mobile' }).ok === true);
check('PC reset ke baad naya PC bind hota hai', post({ action: 'activate', key: kDev.key, machineId: 'm-pc-2', deviceType: 'pc' }).ok === true);
// Mobile reset: PC barkarar
const rstMob = post({ action: 'admin', op: 'resetMachine', passcode: 'newpass99', key: kDev.key, device: 'mobile' });
check('Mobile reset ok, 1 removed 1 remaining', rstMob.ok === true && rstMob.removed === 1 && rstMob.remaining === 1, rstMob);
check('Mobile reset ke baad PC check chalta hai', post({ action: 'check', key: kDev.key, machineId: 'm-pc-2', deviceType: 'pc' }).ok === true);
check('Mobile reset ke baad naya mobile bind hota hai', post({ action: 'activate', key: kDev.key, machineId: 'm-mob-2', deviceType: 'mobile' }).ok === true);
// purani bina-type binding migrate hoti hai, tootti nahi
const kOld = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Old Binding Shop', type: 'lifetime' } });
post({ action: 'activate', key: kOld.key, machineId: 'm-old-pc' });
post({ action: 'check', key: kOld.key, machineId: 'm-old-mob' });
const oldList = post({ action: 'admin', op: 'list', passcode: 'newpass99' }).clients.find(c => c.key === kOld.key);
check('purani bindings unknown type', oldList.devices.length === 2 && oldList.devices.every(d => d.type === 'unknown'), oldList.devices);
check('purana PC check type ke saath migrate', post({ action: 'check', key: kOld.key, machineId: 'm-old-pc', deviceType: 'pc' }).ok === true);
check('purana mobile check type ke saath migrate', post({ action: 'check', key: kOld.key, machineId: 'm-old-mob', deviceType: 'mobile' }).ok === true);
const migList = post({ action: 'admin', op: 'list', passcode: 'newpass99' }).clients.find(c => c.key === kOld.key);
check('migration ke baad types pc+mobile', migList.devices[0].type === 'pc' && migList.devices[1].type === 'mobile', migList.devices);
check('migrated PC reset, mobile barkarar', post({ action: 'admin', op: 'resetMachine', passcode: 'newpass99', key: kOld.key, device: 'pc' }).remaining === 1 &&
  post({ action: 'check', key: kOld.key, machineId: 'm-old-mob', deviceType: 'mobile' }).ok === true);
// dono reset (purana behaviour, device na bhejo to bhi)
check('dono reset ok', post({ action: 'admin', op: 'resetMachine', passcode: 'newpass99', key: kDev.key, device: 'all' }).remaining === 0);
check('reset bina device = dono (back-compat)', post({ action: 'admin', op: 'resetMachine', passcode: 'newpass99', key: kOld.key }).remaining === 0);
check('ghalat device rejected', post({ action: 'admin', op: 'resetMachine', passcode: 'newpass99', key: kDev.key, device: 'tablet' }).ok === false);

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
// Earlier flow logged 9 events: issue x2, activate, device-bound x2
// (apiCheck binds PC-2, then rebinds it after reset), extend, pc-reset,
// revoke, delete.
const act0 = post({ action: 'admin', op: 'activity', passcode: 'newpass99' });
check('activity wrong pass rejected', post({ action: 'admin', op: 'activity', passcode: 'nope' }).ok === false);
check('activity rows from earlier ops', act0.ok === true && act0.activity.length >= 19, act0.activity && act0.activity.length);
check('activity newest first', act0.activity[0].action === 'device-reset' && act0.activity[act0.activity.length - 1].action === 'issued', act0.activity && act0.activity[0]);
check('activity tab auto-created with headers', actCreated === true && actRows[0].join(',') === 'time,action,shopName,key,detail', actRows[0]);
const k3 = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Activity Shop', type: 'year' } });
check('issue for activity ok', k3.ok === true, k3);
const act1 = post({ action: 'admin', op: 'activity', passcode: 'newpass99' });
check('activity logs issue newest', act1.activity[0].action === 'issued' && act1.activity[0].shopName === 'Activity Shop' && act1.activity[0].key === k3.key, act1);
const act3 = post({ action: 'activate', key: k3.key, machineId: 'PC-9' });
check('activate for activity ok', act3.ok === true, act3);
const act2 = post({ action: 'admin', op: 'activity', passcode: 'newpass99' });
check('activity logs activation newest first', act2.activity[0].action === 'activated' && act2.activity[1].action === 'issued', act2);

// v1.3.1: server daysLeft exact (floor) + expiry at the real time.
// Placed AFTER the activity-order test: issue+activate log 2 more events
// and would interleave with k3's pair in the newest-first assertion.
const kExpSoon = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Expiry Shop', type: 'year' } });
check('issue expiry-test key ok', kExpSoon.ok === true, kExpSoon);
const actExp = post({ action: 'activate', key: kExpSoon.key, machineId: 'PC-1' });
check('activate expiry-test key ok', actExp.ok === true, actExp);
const expRowSoon = rows.find(r => r[0] === kExpSoon.key);
expRowSoon[8] = Date.now() + 5 * 3600000;
const chkSoon = post({ action: 'check', key: kExpSoon.key, machineId: 'PC-1' });
check('check expiring in 5h -> active, 0 days left', chkSoon.ok === true && chkSoon.daysLeft === 0, chkSoon);
expRowSoon[8] = Date.now() - 3600000;
const chkPast = post({ action: 'check', key: kExpSoon.key, machineId: 'PC-1' });
check('check expired 1h ago -> expired', chkPast.ok === false && chkPast.status === 'expired', chkPast);
const listExp = post({ action: 'admin', op: 'list', passcode: 'newpass99' });
const expClient = listExp.clients.find(c => c.key === kExpSoon.key);
check('admin list shows just-expired licence as expired, 0 days left', expClient && expClient.status === 'expired' && expClient.daysLeft === 0, expClient);

// ---------- v1.3.0: central sync ----------
const SYNC_DB = {
  savedAt: 1796000000000,
  settings: { shopName: 'Test Shop', address: 'Chak 173', phones: '03001234567', invoicePrefix: 'INV' },
  sales: [{ id: 'sale-1', no: 'INV-20261122-0001', ts: 1796000000000, items: [{ name: 'Sona Urea', qty: 2, rate: 4500, amount: 9000 }], total: 9000, paid: 9000, bal: 0 }],
  products: [{ id: 'p1', name: 'Sona Urea', unit: 'bag', rate: 4500, stock: 10 }],
  customers: [{ id: 'c1', name: 'Ahmed', phone: '03001112222' }],
  users: [{ id: 'u1', username: 'cashier', name: 'Cashier', role: 'staff', hash: 'HASHSECRET', salt: 'SALTSECRET', active: true }],
  payments: [], purchases: [], suppliers: [], holds: [], parked: [], tempLedger: [], logs: [], deleted: [],
  warehouses: [], companies: [], stockTransfers: [], cheques: [], journals: [], loginHistory: [],
};
check('syncPush unknown key rejected', post({ action: 'syncPush', key: 'AMPOS-AAAA-BBBB-CCCC-DDDD', machineId: 'PC-1', baseSeq: null, savedAt: 1, db: SYNC_DB }).ok === false);
// v1.3.1: sync auth rejects a bad checksum before the sheet lookup
const badSync = post({ action: 'syncPush', key: badKey, machineId: 'PC-1', baseSeq: null, savedAt: 1, db: SYNC_DB });
check('syncPush rejects bad checksum', badSync.ok === false && /checksum/i.test(badSync.error || ''), badSync);
const kIssued = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Issued Shop', type: 'year' } });
check('syncPush issued key rejected', post({ action: 'syncPush', key: kIssued.key, machineId: 'PC-1', baseSeq: null, savedAt: 1, db: SYNC_DB }).ok === false);
const kRev = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Rev Shop', type: 'year' } });
post({ action: 'admin', op: 'revoke', passcode: 'newpass99', key: kRev.key });
check('syncPush revoked key rejected', post({ action: 'syncPush', key: kRev.key, machineId: 'PC-1', baseSeq: null, savedAt: 1, db: SYNC_DB }).ok === false);
check('syncPush wrong machine rejected', post({ action: 'syncPush', key: k1.key, machineId: 'PC-999', baseSeq: null, savedAt: 1, db: SYNC_DB }).ok === false);
const push1 = post({ action: 'syncPush', key: k1.key, machineId: 'PC-2', baseSeq: null, savedAt: SYNC_DB.savedAt, db: SYNC_DB });
check('syncPush first ok seq 1', push1.ok === true && push1.seq === 1, push1);
const regStore = fakeSS._tabStore('SyncRegistry');
check('registry row created', regStore && regStore.length === 2 && regStore[1][0] === k1.key, regStore);
const shopSS = createdSS[regStore[1][1]];
check('shop spreadsheet created', !!shopSS, Object.keys(createdSS));
const metaVals = shopSS.getSheetByName('_meta').getDataRange().getValues();
check('_meta has savedAt + seq 1', metaVals.length === 2 && metaVals[0][0] === 'savedAt' && metaVals[1][0] === SYNC_DB.savedAt && metaVals[1][2] === 1, metaVals);
const dbVals = shopSS.getSheetByName('_db').getDataRange().getValues();
check('_db chunks stored', dbVals.length === 2 && dbVals[0][0] === 'chunk' && dbVals[1][0] === 1 && typeof dbVals[1][1] === 'string' && dbVals[1][1].indexOf('INV-20261122-0001') >= 0, dbVals.length);
const pull1 = post({ action: 'syncPull', key: k1.key, machineId: 'PC-2' });
check('syncPull round-trip byte-identical', pull1.ok === true && pull1.seq === 1 && pull1.savedAt === SYNC_DB.savedAt && JSON.stringify(pull1.db) === JSON.stringify(SYNC_DB), pull1.seq);
const kFresh = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Fresh Shop', type: 'year' } });
post({ action: 'activate', key: kFresh.key, machineId: 'PC-1' });
const pullEmpty = post({ action: 'syncPull', key: kFresh.key, machineId: 'PC-1' });
check('syncPull no data returns db null seq 0', pullEmpty.ok === true && pullEmpty.db === null && pullEmpty.seq === 0 && pullEmpty.savedAt === 0, pullEmpty);
check('syncPull no data creates no spreadsheet', Object.keys(createdSS).length === 1, Object.keys(createdSS));
const SYNC_DB2 = JSON.parse(JSON.stringify(SYNC_DB));
SYNC_DB2.savedAt = 1796000001000;
SYNC_DB2.sales.push({ id: 'sale-2', no: 'INV-20261122-0002', ts: 1796000001000, items: [], total: 500, paid: 500, bal: 0 });
const push2 = post({ action: 'syncPush', key: k1.key, machineId: 'PC-2', baseSeq: 1, savedAt: SYNC_DB2.savedAt, db: SYNC_DB2 });
check('syncPush second ok seq 2', push2.ok === true && push2.seq === 2, push2);
const stale = post({ action: 'syncPush', key: k1.key, machineId: 'PC-2', baseSeq: 1, savedAt: 1796000002000, db: SYNC_DB });
check('stale push rejected', stale.ok === false && stale.error === 'stale', stale);
const pull2 = post({ action: 'syncPull', key: k1.key, machineId: 'PC-2' });
check('stale push leaves stored DB unchanged', pull2.seq === 2 && JSON.stringify(pull2.db) === JSON.stringify(SYNC_DB2));
const staleNull = post({ action: 'syncPush', key: k1.key, machineId: 'PC-2', baseSeq: null, savedAt: 1796000003000, db: SYNC_DB });
check('baseSeq null with server data is stale', staleNull.ok === false && staleNull.error === 'stale', staleNull);
const K3_DB = JSON.parse(JSON.stringify(SYNC_DB));
K3_DB.settings = { shopName: 'Activity Shop' };
K3_DB.sales = [];
const k3push = post({ action: 'syncPush', key: k3.key, machineId: 'PC-9', baseSeq: null, savedAt: K3_DB.savedAt, db: K3_DB });
check('second shop push ok seq 1', k3push.ok === true && k3push.seq === 1, k3push);
check('registry has 2 shops', fakeSS._tabStore('SyncRegistry').length === 3, fakeSS._tabStore('SyncRegistry').length);
const pullK1 = post({ action: 'syncPull', key: k1.key, machineId: 'PC-2' });
check('two-shop isolation: k1 data untouched', pullK1.seq === 2 && JSON.stringify(pullK1.db) === JSON.stringify(SYNC_DB2));
const salesTab = shopSS.getSheetByName('sales').getDataRange().getValues();
check('pretty sales tab has invoice numbers', salesTab.length === 3 && salesTab[0][1] === 'Invoice No / انوائس' && salesTab[1][1] === 'INV-20261122-0001' && salesTab[2][1] === 'INV-20261122-0002', salesTab);
const usersTab = shopSS.getSheetByName('users').getDataRange().getValues();
check('users tab has no hash/salt columns', usersTab[0].indexOf('hash') < 0 && usersTab[0].indexOf('salt') < 0 && usersTab[0].join(',') === 'ID,Username,Name / نام,Role / کردار,Active / فعال', usersTab[0]);
const kExp = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Exp Shop', type: 'year' } });
post({ action: 'activate', key: kExp.key, machineId: 'PC-1' });
const expRow = rows.find(r => r[0] === kExp.key);
expRow[8] = Date.now() - 1000; // expiresAt in the past
check('syncPush expired rejected', post({ action: 'syncPush', key: kExp.key, machineId: 'PC-1', baseSeq: null, savedAt: 1, db: SYNC_DB }).ok === false);
check('syncPull expired rejected', post({ action: 'syncPull', key: kExp.key, machineId: 'PC-1' }).ok === false);
const kMulti = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Multi Shop', type: 'lifetime' } });
check('activate device 1 ok', post({ action: 'activate', key: kMulti.key, machineId: 'PC-A' }).ok === true);
check('activate device 2 ok', post({ action: 'activate', key: kMulti.key, machineId: 'PC-B' }).ok === true);
const act3rd = post({ action: 'activate', key: kMulti.key, machineId: 'PC-C' });
check('activate device 3 rejected', act3rd.ok === false && /2 devices/.test(act3rd.error), act3rd);
check('check device 2 ok', post({ action: 'check', key: kMulti.key, machineId: 'PC-B' }).ok === true);
check('check device 3 rejected', post({ action: 'check', key: kMulti.key, machineId: 'PC-C' }).ok === false);
const listMulti = post({ action: 'admin', op: 'list', passcode: 'newpass99' });
const multiRow = listMulti.clients.find(c => c.key === kMulti.key);
check('adminList deviceCount 2', multiRow && multiRow.deviceCount === 2, multiRow);
check('resetMachine clears both devices', post({ action: 'admin', op: 'resetMachine', passcode: 'newpass99', key: kMulti.key }).ok === true);
check('check after reset rebinds device 3', post({ action: 'check', key: kMulti.key, machineId: 'PC-C' }).ok === true);
const listSync = post({ action: 'admin', op: 'list', passcode: 'newpass99' });
const k1Row = listSync.clients.find(c => c.key === k1.key);
check('adminList lastSyncAt set for synced client', k1Row && k1Row.lastSyncAt > 0 && k1Row.syncSeq === 2, k1Row);
const freshRow = listSync.clients.find(c => c.key === kFresh.key);
check('adminList never-synced client has null sync fields', freshRow && freshRow.lastSyncAt === null && freshRow.syncSeq === 0, freshRow);

// ---------- v1.3.0 audit fixes: server side ----------
const kAudit = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Audit Shop', type: 'year' } });
post({ action: 'activate', key: kAudit.key, machineId: 'PC-A1' });
const aPush1 = post({ action: 'syncPush', key: kAudit.key, machineId: 'PC-A1', baseSeq: null, savedAt: SYNC_DB.savedAt, db: SYNC_DB });
check('audit shop first push ok', aPush1.ok === true && aPush1.seq === 1, aPush1);
const auditReg = fakeSS._tabStore('SyncRegistry').find(r => r[0] === kAudit.key);
const auditSS = createdSS[auditReg[1]];
const dbCalls = auditSS._tabStore('_db')._calls || [];
check('M8: _db write sets plain-text format', dbCalls.indexOf('fmt:@') >= 0, dbCalls);
check('M8: format set before data values written', dbCalls.indexOf('fmt:@') < dbCalls.lastIndexOf('setValues'), dbCalls);
// M9: all three cosmetic writes throw -> push must still succeed with new seq
const origPretty = sandbox.writeShopPrettyTabs_;
const origTop = sandbox.writeShopTopItems_;
const origDash = sandbox.writeShopLightDashboard_;
sandbox.writeShopPrettyTabs_ = function() { throw new Error('pretty boom'); };
sandbox.writeShopTopItems_ = function() { throw new Error('top boom'); };
sandbox.writeShopLightDashboard_ = function() { throw new Error('dash boom'); };
const SYNC_DB_A2 = JSON.parse(JSON.stringify(SYNC_DB));
SYNC_DB_A2.savedAt = 1796000005000;
const aPush2 = post({ action: 'syncPush', key: kAudit.key, machineId: 'PC-A1', baseSeq: 1, savedAt: SYNC_DB_A2.savedAt, db: SYNC_DB_A2 });
check('M9: cosmetic write failure does not fail push', aPush2.ok === true && aPush2.seq === 2, aPush2);
const aPull2 = post({ action: 'syncPull', key: kAudit.key, machineId: 'PC-A1' });
check('M9: _db still written despite cosmetic failure', aPull2.ok === true && aPull2.seq === 2 && JSON.stringify(aPull2.db) === JSON.stringify(SYNC_DB_A2));
sandbox.writeShopPrettyTabs_ = origPretty;
sandbox.writeShopTopItems_ = origTop;
sandbox.writeShopLightDashboard_ = origDash;
// syncPush validation: DB missing a core collection is rejected, server copy untouched
const badDb = JSON.parse(JSON.stringify(SYNC_DB));
delete badDb.sales;
const badPush = post({ action: 'syncPush', key: kAudit.key, machineId: 'PC-A1', baseSeq: 2, savedAt: 1796000006000, db: badDb });
check('syncPush rejects DB missing a collection', badPush.ok === false && /sales/.test(badPush.error || ''), badPush);
const aPull3 = post({ action: 'syncPull', key: kAudit.key, machineId: 'PC-A1' });
check('rejected push leaves server DB unchanged', aPull3.seq === 2 && JSON.stringify(aPull3.db) === JSON.stringify(SYNC_DB_A2));
// M10: registry id unopenable -> loud fail, no new spreadsheet, registry untouched
const auditId = auditReg[1];
const savedAuditSS = createdSS[auditId];
delete createdSS[auditId];
const ssCountBefore = Object.keys(createdSS).length;
const m10push = post({ action: 'syncPush', key: kAudit.key, machineId: 'PC-A1', baseSeq: null, savedAt: 1796000007000, db: SYNC_DB });
check('M10: unopenable shop spreadsheet fails loudly', m10push.ok === false && /nahi khul rahi/.test(m10push.error || ''), m10push);
check('M10: no new spreadsheet created', Object.keys(createdSS).length === ssCountBefore);
const auditRegAfter = fakeSS._tabStore('SyncRegistry').find(r => r[0] === kAudit.key);
check('M10: registry row untouched', auditRegAfter && auditRegAfter[1] === auditId, auditRegAfter);
createdSS[auditId] = savedAuditSS;
const m10pull = post({ action: 'syncPull', key: kAudit.key, machineId: 'PC-A1' });
check('M10: sync works again after spreadsheet restored', m10pull.ok === true && m10pull.seq === 2, m10pull);
// readShopDb_ sorts chunks by chunk number, not row order
const kChunk = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Chunk Shop', type: 'year' } });
post({ action: 'activate', key: kChunk.key, machineId: 'PC-C1' });
const cPush = post({ action: 'syncPush', key: kChunk.key, machineId: 'PC-C1', baseSeq: null, savedAt: SYNC_DB.savedAt, db: SYNC_DB });
check('chunk shop push ok', cPush.ok === true && cPush.seq === 1, cPush);
const chunkReg = fakeSS._tabStore('SyncRegistry').find(r => r[0] === kChunk.key);
const chunkSS = createdSS[chunkReg[1]];
const chunkJson = JSON.stringify({ settings: { shopName: 'Chunk Shop' }, marker: 42 });
const half = Math.floor(chunkJson.length / 2);
const cstore = chunkSS._tabStore('_db');
cstore.length = 0;
cstore.push(['chunk', 'data'], [2, chunkJson.slice(half)], [1, chunkJson.slice(0, half)]);
const cPull = post({ action: 'syncPull', key: kChunk.key, machineId: 'PC-C1' });
check('readShopDb_ sorts chunks by chunk number', cPull.ok === true && cPull.db && cPull.db.marker === 42 && cPull.db.settings.shopName === 'Chunk Shop', cPull);

// ---------- v1.3.1: M-S8 atomic push + fallback, M-S11 pushId, M-S12 re-auth ----------
const kS8 = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Atomic Shop', type: 'year' } });
post({ action: 'activate', key: kS8.key, machineId: 'PC-S8' });
const s8Push1 = post({ action: 'syncPush', key: kS8.key, machineId: 'PC-S8', baseSeq: null, savedAt: SYNC_DB.savedAt, db: SYNC_DB });
check('M-S8 setup: first push ok seq 1', s8Push1.ok === true && s8Push1.seq === 1, s8Push1);
const s8Reg = fakeSS._tabStore('SyncRegistry').find(r => r[0] === kS8.key);
const s8SS = createdSS[s8Reg[1]];
const S8_DB2 = JSON.parse(JSON.stringify(SYNC_DB));
S8_DB2.savedAt = 1796000010000;
S8_DB2.sales.push({ id: 'sale-9', no: 'INV-20261122-0009', ts: 1796000010000, items: [], total: 700, paid: 700, bal: 0 });
const s8Push2 = post({ action: 'syncPush', key: kS8.key, machineId: 'PC-S8', baseSeq: 1, savedAt: S8_DB2.savedAt, db: S8_DB2 });
check('M-S8 setup: second push ok seq 2', s8Push2.ok === true && s8Push2.seq === 2, s8Push2);
const S8_DB3 = JSON.parse(JSON.stringify(S8_DB2));
S8_DB3.savedAt = 1796000020000;
// M-S8: write throws mid-way (quota/row-limit/timeout) after clearing the staging slot
const origWriteSlot = sandbox.writeShopDbSlot_;
sandbox.writeShopDbSlot_ = function(ss, slot, db) {
  const sh = sandbox.getShopSheet_(ss, sandbox.dbSheetName_(slot));
  sandbox.clearSyncValues_(sh, 2);
  throw new Error('quota boom');
};
const s8Fail = post({ action: 'syncPush', key: kS8.key, machineId: 'PC-S8', baseSeq: 2, savedAt: S8_DB3.savedAt, db: S8_DB3 });
check('M-S8: mid-write failure returns error', s8Fail.ok === false, s8Fail);
const s8PullAfterFail = post({ action: 'syncPull', key: kS8.key, machineId: 'PC-S8' });
check('M-S8: failed push leaves old data readable at old seq', s8PullAfterFail.ok === true && s8PullAfterFail.seq === 2 && JSON.stringify(s8PullAfterFail.db) === JSON.stringify(S8_DB2), s8PullAfterFail.seq);
// M-S8: write "succeeds" but stores garbage -> verify must reject, old data stays
sandbox.writeShopDbSlot_ = function(ss, slot, db) {
  const sh = sandbox.getShopSheet_(ss, sandbox.dbSheetName_(slot));
  sandbox.clearSyncValues_(sh, 2);
  sh.getRange(1, 1, 1, 2).setValues([['chunk', 'data']]);
  sh.getRange(2, 1, 1, 2).setValues([[1, '{garbage json']]);
};
const s8Garbage = post({ action: 'syncPush', key: kS8.key, machineId: 'PC-S8', baseSeq: 2, savedAt: S8_DB3.savedAt, db: S8_DB3 });
check('M-S8: unverifiable write is rejected', s8Garbage.ok === false, s8Garbage);
const s8PullAfterGarbage = post({ action: 'syncPull', key: kS8.key, machineId: 'PC-S8' });
check('M-S8: unverifiable write leaves old data readable', s8PullAfterGarbage.ok === true && s8PullAfterGarbage.seq === 2 && JSON.stringify(s8PullAfterGarbage.db) === JSON.stringify(S8_DB2));
sandbox.writeShopDbSlot_ = origWriteSlot;
// M-S8: a normal push after the failures recovers (writes the staging slot, commits)
const s8Repair = post({ action: 'syncPush', key: kS8.key, machineId: 'PC-S8', baseSeq: 2, savedAt: S8_DB3.savedAt, db: S8_DB3 });
check('M-S8: push after failures succeeds seq 3', s8Repair.ok === true && s8Repair.seq === 3, s8Repair);
const s8PullRepair = post({ action: 'syncPull', key: kS8.key, machineId: 'PC-S8' });
check('M-S8: repaired push data reads back, no fallback flag', s8PullRepair.ok === true && s8PullRepair.seq === 3 && s8PullRepair.fallback !== true && JSON.stringify(s8PullRepair.db) === JSON.stringify(S8_DB3));
// M-S8: active slot corrupt -> pull falls back to last good snapshot with warning
const dbAStore = s8SS._tabStore('_db');
dbAStore.length = 0;
dbAStore.push(['chunk', 'data'], [1, '{corrupt']);
const s8PullFallback = post({ action: 'syncPull', key: kS8.key, machineId: 'PC-S8' });
check('M-S8: corrupt active slot falls back to last good snapshot', s8PullFallback.ok === true && s8PullFallback.fallback === true && s8PullFallback.seq === 3 && JSON.stringify(s8PullFallback.db) === JSON.stringify(S8_DB2), s8PullFallback);
check('M-S8: fallback carries a warning', typeof s8PullFallback.warning === 'string' && s8PullFallback.warning.length > 0, s8PullFallback.warning);
// M-S8: next push repairs the corrupt slot in place (target = corrupt active slot)
const s8Repair2 = post({ action: 'syncPush', key: kS8.key, machineId: 'PC-S8', baseSeq: 3, savedAt: S8_DB3.savedAt, db: S8_DB3 });
check('M-S8: push repairs corrupt active slot seq 4', s8Repair2.ok === true && s8Repair2.seq === 4, s8Repair2);
const s8PullRepair2 = post({ action: 'syncPull', key: kS8.key, machineId: 'PC-S8' });
check('M-S8: repaired slot reads back clean', s8PullRepair2.ok === true && s8PullRepair2.seq === 4 && s8PullRepair2.fallback !== true && JSON.stringify(s8PullRepair2.db) === JSON.stringify(S8_DB3));
// M-S11: same pushId twice -> second returns current seq without rewrite / seq inflation
const S8_DB4 = JSON.parse(JSON.stringify(S8_DB3));
S8_DB4.savedAt = 1796000040000;
const s11Push1 = post({ action: 'syncPush', key: kS8.key, machineId: 'PC-S8', baseSeq: 4, savedAt: S8_DB4.savedAt, db: S8_DB4, pushId: 'push-001' });
check('M-S11: first push with pushId ok seq 5', s11Push1.ok === true && s11Push1.seq === 5, s11Push1);
const s11Retry = post({ action: 'syncPush', key: kS8.key, machineId: 'PC-S8', baseSeq: 4, savedAt: S8_DB4.savedAt, db: S8_DB4, pushId: 'push-001' });
check('M-S11: same pushId returns current seq without rewrite', s11Retry.ok === true && s11Retry.seq === 5 && s11Retry.duplicate === true, s11Retry);
const s11Pull = post({ action: 'syncPull', key: kS8.key, machineId: 'PC-S8' });
check('M-S11: no seq inflation after duplicate push', s11Pull.seq === 5 && JSON.stringify(s11Pull.db) === JSON.stringify(S8_DB4));
const S8_DB5 = JSON.parse(JSON.stringify(S8_DB4));
S8_DB5.savedAt = 1796000050000;
const s11Push2 = post({ action: 'syncPush', key: kS8.key, machineId: 'PC-S8', baseSeq: 5, savedAt: S8_DB5.savedAt, db: S8_DB5, pushId: 'push-002' });
check('M-S11: new pushId proceeds normally seq 6', s11Push2.ok === true && s11Push2.seq === 6, s11Push2);
const S8_DB6 = JSON.parse(JSON.stringify(S8_DB5));
S8_DB6.savedAt = 1796000060000;
const s11NoId = post({ action: 'syncPush', key: kS8.key, machineId: 'PC-S8', baseSeq: 6, savedAt: S8_DB6.savedAt, db: S8_DB6 });
check('M-S11: push without pushId works as before seq 7', s11NoId.ok === true && s11NoId.seq === 7, s11NoId);
// M-S12: key revoked between outer auth and the locked write is rejected, nothing written
const origAuth = sandbox.syncAuth_;
let authCalls = 0;
sandbox.syncAuth_ = function(req) {
  authCalls++;
  if (authCalls === 2) return { ok: false, status: 'revoked', error: 'License revoke ho gayi hai — sync band hai.' };
  return origAuth(req);
};
const S8_DB7 = JSON.parse(JSON.stringify(S8_DB6));
S8_DB7.savedAt = 1796000070000;
const s12Push = post({ action: 'syncPush', key: kS8.key, machineId: 'PC-S8', baseSeq: 7, savedAt: S8_DB7.savedAt, db: S8_DB7 });
check('M-S12: revoke between auth and write is rejected', s12Push.ok === false && s12Push.status === 'revoked', s12Push);
check('M-S12: auth ran twice (outer + inside lock)', authCalls === 2, authCalls);
sandbox.syncAuth_ = origAuth;
const s12Pull = post({ action: 'syncPull', key: kS8.key, machineId: 'PC-S8' });
check('M-S12: rejected push wrote nothing', s12Pull.seq === 7 && JSON.stringify(s12Pull.db) === JSON.stringify(S8_DB6));
// ---------- v1.3.3: server tombstone union (clock-jump prune protection) ----------
const kTomb = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Tomb Shop', type: 'lifetime' } });
post({ action: 'activate', key: kTomb.key, machineId: 'PC-T1' });
const _tNow = Date.now();
const TOMB_DB1 = JSON.parse(JSON.stringify(SYNC_DB));
TOMB_DB1.savedAt = _tNow;
TOMB_DB1.deleted = [
  { id: 'gone-1', ts: _tNow - 10 * 86400000 },
  { id: 'gone-old', ts: _tNow - 100 * 86400000 },
  { id: 'gone-max', ts: _tNow - 20 * 86400000 },
];
const tPush1 = post({ action: 'syncPush', key: kTomb.key, machineId: 'PC-T1', baseSeq: null, savedAt: _tNow, db: TOMB_DB1 });
check('v1.3.3 tombstone shop first push ok', tPush1.ok === true && tPush1.seq === 1, tPush1);
const tPull1 = post({ action: 'syncPull', key: kTomb.key, machineId: 'PC-T1' });
check('v1.3.3 server expires >90d tombstones by server clock, keeps fresh',
  tPull1.db.deleted.some(d => d.id === 'gone-1') && tPull1.db.deleted.some(d => d.id === 'gone-max') &&
  !tPull1.db.deleted.some(d => d.id === 'gone-old'), tPull1.db.deleted);
// clock-jumped client wiped its tombstones and pushes empty deleted[]
const TOMB_DB2 = JSON.parse(JSON.stringify(TOMB_DB1));
TOMB_DB2.savedAt = _tNow + 1000;
TOMB_DB2.deleted = [];
const tPush2 = post({ action: 'syncPush', key: kTomb.key, machineId: 'PC-T1', baseSeq: 1, savedAt: _tNow + 1000, db: TOMB_DB2 });
check('v1.3.3 empty-deleted push ok', tPush2.ok === true && tPush2.seq === 2, tPush2);
const tPull2 = post({ action: 'syncPull', key: kTomb.key, machineId: 'PC-T1' });
check('v1.3.3 union keeps stored tombstones against empty incoming list',
  tPull2.db.deleted.some(d => d.id === 'gone-1') && tPull2.db.deleted.some(d => d.id === 'gone-max'), tPull2.db.deleted);
const TOMB_DB3 = JSON.parse(JSON.stringify(TOMB_DB2));
TOMB_DB3.savedAt = _tNow + 2000;
TOMB_DB3.deleted = [
  { id: 'gone-max', ts: _tNow - 5 * 86400000 },
  { id: 'gone-2', ts: _tNow - 1 * 86400000 },
];
const tPush3 = post({ action: 'syncPush', key: kTomb.key, machineId: 'PC-T1', baseSeq: 2, savedAt: _tNow + 2000, db: TOMB_DB3 });
check('v1.3.3 union push ok', tPush3.ok === true && tPush3.seq === 3, tPush3);
const tPull3 = post({ action: 'syncPull', key: kTomb.key, machineId: 'PC-T1' });
const _goneMax = tPull3.db.deleted.find(d => d.id === 'gone-max');
check('v1.3.3 union keeps max ts per id + merges new tombstones',
  _goneMax && _goneMax.ts === _tNow - 5 * 86400000 &&
  tPull3.db.deleted.some(d => d.id === 'gone-1') && tPull3.db.deleted.some(d => d.id === 'gone-2'),
  tPull3.db.deleted);
// adminDelete removes the registry row but keeps the shop spreadsheet (backup)
const k3RegBefore = fakeSS._tabStore('SyncRegistry').find(r => r[0] === k3.key);
const k3SsId = k3RegBefore && k3RegBefore[1];
check('adminDelete test setup: k3 has registry row', !!k3SsId, k3RegBefore);
const delK3 = post({ action: 'admin', op: 'delete', passcode: 'newpass99', key: k3.key });
check('adminDelete ok', delK3.ok === true, delK3);
check('adminDelete removes registry row', !fakeSS._tabStore('SyncRegistry').find(r => r[0] === k3.key));
check('adminDelete keeps shop spreadsheet as backup', !!createdSS[k3SsId]);
// apiCheck device bind is logged in the activity feed
const actAfter = post({ action: 'admin', op: 'activity', passcode: 'newpass99' });
check('apiCheck device bind is logged', actAfter.ok && actAfter.activity.some(a => a.action === 'device-bound'), actAfter.activity && actAfter.activity.slice(0, 5));
// M11: brute-force lockout (passcode is newpass99 at this point)
check('lockout setup: good login resets counter', post({ action: 'admin', op: 'login', passcode: 'newpass99' }).ok === true);
for (let i = 0; i < 5; i++) post({ action: 'admin', op: 'login', passcode: 'wrongpass' });
const locked = post({ action: 'admin', op: 'login', passcode: 'newpass99' });
check('M11: 6th attempt locked even with right passcode', locked.ok === false && /minute/.test(locked.error || ''), locked);
check('M11: list op also blocked while locked', post({ action: 'admin', op: 'list', passcode: 'newpass99' }).ok === false);
props.ADMIN_LOCKED_UNTIL = String(Date.now() - 1000); // simulate lockout expiry
const afterLock = post({ action: 'admin', op: 'login', passcode: 'newpass99' });
check('M11: correct passcode works after lockout expiry', afterLock.ok === true, afterLock);
check('M11: success clears fail counter', props.ADMIN_FAIL_COUNT === undefined);
const oneWrong = post({ action: 'admin', op: 'login', passcode: 'wrongpass' });
check('M11: single failure after reset is not locked', oneWrong.ok === false && oneWrong.error === 'Ghalat passcode.', oneWrong);
check('M11: cleanup login ok', post({ action: 'admin', op: 'login', passcode: 'newpass99' }).ok === true);
// setPasscode guard: licenses exist -> first-time setup refused
const savedPass = props.ADMIN_PASSCODE;
delete props.ADMIN_PASSCODE;
const setGuard = post({ action: 'admin', op: 'setPasscode', newPass: 'takeover1' });
check('setPasscode refused when licenses exist', setGuard.ok === false && /licenses pehle se/.test(setGuard.error || ''), setGuard);
check('setPasscode guard leaves no passcode set', props.ADMIN_PASSCODE === undefined);
props.ADMIN_PASSCODE = savedPass;
check('passcode restored after guard test', post({ action: 'admin', op: 'login', passcode: 'newpass99' }).ok === true);
// API_URL: doGet serves the panel with the live deployment URL, falls back if getUrl fails
const servedHtml = sandbox.doGet({ parameter: {} }).getContent();
check('doGet serves panel with live deployment URL', servedHtml.indexOf('TEST-LIVE-URL') >= 0 && servedHtml.indexOf('AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ') < 0, servedHtml.slice(servedHtml.indexOf('API_URL'), servedHtml.indexOf('API_URL') + 120));
const savedScriptApp = sandbox.ScriptApp;
sandbox.ScriptApp = { getService() { throw new Error('no service'); } };
const fallbackHtml = sandbox.doGet({ parameter: {} }).getContent();
check('doGet falls back to hardcoded URL if getUrl fails', fallbackHtml.indexOf('AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ') >= 0);
sandbox.ScriptApp = savedScriptApp;
check('doGet derives URL via ScriptApp.getService().getUrl()', codegs.includes('ScriptApp.getService().getUrl()'));

// ---------- panel HTML / client script ----------
const html = sandbox.PANEL_HTML;
check('panel has loading div', html.includes('id="login-loading"'));
check('panel has error div + retry', html.includes('id="login-error"') && html.includes('Dobara koshish karein'));
check('panel has API_URL (exec)', html.includes('script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec'));
check('panel has fetch transport', html.includes("fetch(API_URL, { method: 'POST'"));
check('panel has 60s timeout', html.includes('}, 60000);'));
check('panel timeout message says 60 seconds', html.includes('(60 second timeout)'));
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

// ---------- v1.3.0 panel: central sync columns ----------
check('panel has Last Sync column header', html.includes('<th>Last Sync</th>'));
check('panel empty-row colspan is 10', html.includes('colspan="10"'));
check('panel script has fmtSyncTime', sm[1].includes('function fmtSyncTime'));
check('panel render shows device count', sm[1].includes("deviceCount + '/2'"));
check('panel render shows last sync time', sm[1].includes('fmtSyncTime(c.lastSyncAt)'));
check('panel detail shows sync rows', sm[1].includes('Last Sync'));

// ---------- v1.3.0 audit fixes: panel ----------
check('panel has recheckList helper', sm[1].includes('function recheckList'));
check('panel re-checks state after issue/extend/convert error', (sm[1].match(/recheckList\(/g) || []).length === 4); // def + issueKey + extendKey + convertKey
check('panel issueKey keeps new-key UI in showNewKey', sm[1].includes('function showNewKey'));
check('panel CSV downloads emit UTF-8 BOM', (sm[1].match(/String\.fromCharCode\(0xFEFF\)/g) || []).length === 2);
check('panel doLogin surfaces server error (lockout msg)', sm[1].includes("r.error || 'Ghalat passcode.'"));
check('panel revenueBuckets includes expired clients', sm[1].includes("c.status !== 'expired'"));
check('panel actText knows device-bound', sm[1].includes("'device-bound'"));

// ---------- v1.3.1: convert year key to lifetime (same key, no re-activation) ----------
// Deliberate: an 'issued' (not yet activated) year key MAY convert — activation
// later uses the new type (lifetime => expiresAt null). Extend refuses 'issued'
// because it needs an existing expiry to extend from; convert has no such need.
const kc = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Convert Shop', type: 'year' } });
check('convert setup: year key issued', kc.ok === true, kc);
const actKc = post({ action: 'activate', key: kc.key, machineId: 'PC-1' });
check('convert setup: year key activated', actKc.ok === true && actKc.type === 'year' && actKc.expiresAt > Date.now(), actKc);
const conv = post({ action: 'admin', op: 'convertLifetime', passcode: 'newpass99', key: kc.key });
check('convertLifetime ok', conv.ok === true && conv.type === 'lifetime' && conv.expiresAt === null, conv);
const listConv = post({ action: 'admin', op: 'list', passcode: 'newpass99' });
const convRow = (listConv.clients || []).filter(function(c){ return c.key === kc.key; })[0];
check('convertLifetime: list shows lifetime, no expiry', !!convRow && convRow.type === 'lifetime' && (convRow.expiresAt === null || convRow.expiresAt === '' || convRow.expiresAt === undefined), convRow);
const chkConv = post({ action: 'check', key: kc.key, machineId: 'PC-1' });
check('convertLifetime: check returns lifetime, no expiry', chkConv.ok === true && chkConv.type === 'lifetime' && chkConv.expiresAt === null && chkConv.daysLeft === null, chkConv);
check('convertLifetime: already lifetime refused', post({ action: 'admin', op: 'convertLifetime', passcode: 'newpass99', key: kc.key }).ok === false);
check('convertLifetime: wrong passcode refused', post({ action: 'admin', op: 'convertLifetime', passcode: 'nope', key: kc.key }).ok === false);
check('convertLifetime: unknown key refused', post({ action: 'admin', op: 'convertLifetime', passcode: 'newpass99', key: 'AMPOS-XXXX-XXXX-XXXX-XXXX' }).ok === false);
const ki = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Issued Shop', type: 'year' } });
check('convertLifetime: issued (not yet activated) key converts ok', ki.ok === true && post({ action: 'admin', op: 'convertLifetime', passcode: 'newpass99', key: ki.key }).ok === true, ki);
const kr = post({ action: 'admin', op: 'issue', passcode: 'newpass99', data: { shopName: 'Revoke Shop', type: 'year' } });
check('convert setup: revoke-target issued', kr.ok === true, kr);
check('convert setup: revoke-target revoked', post({ action: 'admin', op: 'revoke', passcode: 'newpass99', key: kr.key }).ok === true);
check('convertLifetime: revoked refused', post({ action: 'admin', op: 'convertLifetime', passcode: 'newpass99', key: kr.key }).ok === false);
const actConv = post({ action: 'admin', op: 'activity', passcode: 'newpass99' });
check('convertLifetime: activity logged', actConv.ok === true && actConv.activity.some(function(a){ return a.action === 'converted' && a.key === kc.key; }), actConv.activity && actConv.activity.slice(0, 5));
check('panel has convert button', html.includes('data-act="convertKey"'));
check('panel script has convertKey', sm[1].includes('function convertKey'));
check('panel convert dispatches via onPanelClick', sm[1].includes("act === 'convertKey'"));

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
  check('CSV header correct', csvLines[0] === 'Shop,Owner,Phone,Key,Type,Status,Activated,Expiry,Days Left,Last Sync', csvLines[0]);
  check('CSV quotes field with comma', csv.includes('"Ahmed, Agro"'), csv);
  check('CSV doubles inner quotes', csv.includes('"Ali ""Boss"" Khan"'), csv);
  check('CSV has header + 2 rows', csvLines.length === 3, csvLines.length);
  check('CSV active row has type/status', csvLines[1].indexOf(',1-Year,active,') >= 0, csvLines[1]);
  check('CSV lifetime row has empty dates', csvLines[2].indexOf('Lifetime,issued,,,') >= 0, csvLines[2]);
  check('CSV has 10 columns incl Last Sync', csvLines[2].split(',').length === 10, csvLines[2]);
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
  domSandbox.CLIENTS = [
    { shopName: 'A', key: 'K1', type: 'year', status: 'active', activatedAt: Date.UTC(nowM.getFullYear(), nowM.getMonth(), 5) },
    { shopName: 'B', key: 'K2', type: 'lifetime', status: 'active', activatedAt: Date.UTC(nowM.getFullYear(), nowM.getMonth(), 6) },
    { shopName: 'C', key: 'K3', type: 'year', status: 'issued', activatedAt: Date.UTC(nowM.getFullYear(), nowM.getMonth(), 7) },
    { shopName: 'D', key: 'K4', type: 'year', status: 'expired', activatedAt: Date.UTC(nowM.getFullYear(), nowM.getMonth(), 8) },
    { shopName: 'E', key: 'K5', type: 'lifetime', status: 'revoked', activatedAt: Date.UTC(nowM.getFullYear(), nowM.getMonth(), 9) },
  ];
  const rb2 = domSandbox.revenueBuckets();
  check('revenueBuckets counts expired, excludes revoked/issued', rb2[rb2.length - 1].rev === 39000, rb2[rb2.length - 1]);
  domSandbox.SETTINGS = { priceYear: null, priceLifetime: null };
  check('revenueBuckets null when prices unset', domSandbox.revenueBuckets() === null);
  // v1.2.0: client detail view
  domSandbox.CLIENTS = [
    { shopName: 'Detail Shop', owner: 'Ali', phone: '03001234567', key: 'AMPOS-DETA-IL00-0000', type: 'year', status: 'active', activatedAt: Date.UTC(2026, 0, 10), expiresAt: Date.UTC(2027, 0, 10), lastCheck: Date.UTC(2026, 0, 20), daysLeft: 300, notes: 'Paid', machineId: 'pc:m-test-123,mobile:m-test-456', deviceCount: 2, devices: [{ id: 'm-test-123', type: 'pc', lastSeen: Date.UTC(2026, 0, 20, 12, 0) }, { id: 'm-test-456', type: 'mobile', lastSeen: Date.UTC(2026, 0, 19, 9, 30) }, { id: 'm-old-789', type: 'unknown', lastSeen: null }], lastSyncAt: Date.UTC(2026, 0, 20, 12, 0) },
  ];
  domSandbox.ACTIVITY = [
    { time: Date.UTC(2026, 0, 10), action: 'activated', shopName: 'Detail Shop', key: 'AMPOS-DETA-IL00-0000', detail: '' },
    { time: Date.UTC(2026, 0, 9), action: 'issued', shopName: 'Other Shop', key: 'AMPOS-OTHE-R000-0000', detail: '' },
  ];
  domSandbox.showDetail('AMPOS-DETA-IL00-0000');
  check('showDetail shows client fields', els['detail-body'].innerHTML.includes('AMPOS-DETA-IL00-0000') && els['detail-body'].innerHTML.includes('Detail Shop'));
  check('showDetail PC + Mobile alag, last connect ke saath', els['detail-body'].innerHTML.includes('<b>PC</b>') && els['detail-body'].innerHTML.includes('<b>Mobile</b>') && els['detail-body'].innerHTML.includes('aakhri connect'));
  check('showDetail purani binding label', els['detail-body'].innerHTML.includes('purani binding'));
  check('showDetail alag reset buttons', els['detail-body'].innerHTML.includes('data-act="resetPc"') && els['detail-body'].innerHTML.includes('data-act="resetMobile"') && els['detail-body'].innerHTML.includes('data-act="resetAll"'));
  check('showDetail shows devices + last sync', els['detail-body'].innerHTML.includes('2 / 2') && els['detail-body'].innerHTML.includes('Last Sync') && els['detail-body'].innerHTML.includes('20/1'));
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
  // v1.3.0: render() shows device count + last sync in the clients table
  domSandbox.CLIENTS = [
    { shopName: 'Sync Shop', owner: 'Ali', phone: '03001234567', key: 'AMPOS-SYNC-0000-0000', type: 'year', status: 'active', activatedAt: Date.UTC(2026, 0, 10), expiresAt: Date.UTC(2027, 0, 10), lastCheck: Date.UTC(2026, 0, 20), daysLeft: 300, machineBound: true, deviceCount: 2, lastSyncAt: Date.UTC(2026, 0, 20, 12, 0) },
    { shopName: 'Never Shop', owner: '', phone: '', key: 'AMPOS-NEVE-R000-0000', type: 'lifetime', status: 'issued', activatedAt: null, expiresAt: null, lastCheck: null, daysLeft: null, machineBound: false, deviceCount: null, lastSyncAt: null },
  ];
  domSandbox.SETTINGS = { priceYear: 7000, priceLifetime: 25000 };
  domSandbox.ACTIVITY = [];
  els['f-status'].value = '';
  els['f-type-filter'].value = '';
  domSandbox.render();
  check('render shows device count 2/2', els['rows'].innerHTML.includes('2/2'));
  check('render shows last sync time', els['rows'].innerHTML.includes('20/1'));
  check('render shows dash for never-synced', els['rows'].innerHTML.includes('—'));
  // v1.3.0 audit: doLogin lockout surfacing + recheckList (fetch stub override)
  domSandbox.fetch = function(url, opts){
    const body = JSON.parse(opts.body);
    if (body.op === 'login') return Promise.resolve({ json(){ return Promise.resolve({ ok: false, error: 'Bohat zyada ghalat koshishein — 5 minute baad dobara koshish karein.' }); } });
    if (body.op === 'list') return Promise.resolve({ json(){ return Promise.resolve({ ok: true, clients: [
      { key: 'K-OLD', shopName: 'Old', type: 'year', status: 'active' },
      { key: 'K-NEW', shopName: 'New', type: 'lifetime', status: 'issued' },
    ] }); } });
    return Promise.reject(new Error('network down'));
  };
  els['pass'].value = 'wrongpass';
  domSandbox.doLogin();
  await new Promise(r => setTimeout(r, 50));
  check('doLogin surfaces server lockout message', els['login-msg'].textContent.indexOf('minute baad') >= 0, els['login-msg'].textContent);
  domSandbox.CLIENTS = [{ key: 'K-OLD', shopName: 'Old', type: 'year', status: 'active' }];
  let recheckFound = null, recheckMissed = false;
  domSandbox.recheckList(function(list){
    let f = null;
    list.forEach(function(c){ if (c.key === 'K-NEW') f = c; });
    return f;
  }, function(c){ recheckFound = c; }, function(){ recheckMissed = true; });
  await new Promise(r => setTimeout(r, 50));
  check('recheckList finds op result after error', recheckFound && recheckFound.key === 'K-NEW' && domSandbox.CLIENTS.length === 2, recheckFound);
  domSandbox.recheckList(function(){ return null; }, function(){ recheckFound = 'wrong'; }, function(){ recheckMissed = true; });
  await new Promise(r => setTimeout(r, 50));
  check('recheckList reports not-found when op did not land', recheckMissed === true && recheckFound && recheckFound.key === 'K-NEW', recheckMissed);
  finish();
})();

function finish(){
  console.log(passed + '/' + (passed + failed) + ' tests pass');
  if (failed) process.exit(1);
}
