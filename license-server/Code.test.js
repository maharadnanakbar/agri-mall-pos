// Functional tests for Code.gs (license server + admin panel v2).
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
const fakeSheet = {
  getDataRange() { return { getValues() { return rows.map(r => r.slice()); } }; },
  appendRow(r) { rows.push(r.slice()); },
  getRange(rowNum, col) {
    return { setValue(v) { rows[rowNum - 1][col - 1] = v; } };
  },
  deleteRow(rowNum) { rows.splice(rowNum - 1, 1); },
  setFrozenRows() {},
};
const fakeSS = {
  getSheetByName() { return fakeSheet; },
  insertSheet() { return fakeSheet; },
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
check('issue year ok', k1.ok === true && /^ASPOS-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(k1.key), k1);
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

console.log(passed + '/' + (passed + failed) + ' tests pass');
if (failed) process.exit(1);
