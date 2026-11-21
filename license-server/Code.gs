/**
 * Agri Mall POS — License Server + Admin Panel (FREE, Google Apps Script)
 *
 * YE EK HI FILE hai: is ko ek Apps Script project me paste karein aur
 * "Deploy > New deployment > Web app" se deploy karein
 * (Execute as: Me, Who has access: Anyone). Deploy ke baad jo /exec URL
 * milega, wohi (1) admin panel ka link hai (browser me kholein) aur
 * (2) POS app ka LICENSE_ENDPOINT hai.
 *
 * Kaam:
 *  - License API (POS app ke liye): POST action=activate / check
 *  - Admin panel (Akbar ke liye): doGet() se HTML page — passcode login,
 *    client list, nayi key banana, revoke / extend / PC reset / delete.
 *  - VIP dashboard (20 Nov 2026): KPI cards, graphs (activations, type
 *    donut, status bars), expiry alerts aur WhatsApp renewal reminders —
 *    sab adminList() ke data se, koi naya server call nahi.
 *  - v2 (20 Nov 2026): admin panel ab google.script.run ki bajaye seedha
 *    isi /exec URL ko fetch POST karta hai (doPost action=admin) — pehla
 *    tareeqa har browser me khaali page dikhata tha (login form kabhi load
 *    nahi hota tha), naya tareeqa license API jaisa hai jo test shuda hai.
 *    Panel me loading message + 15s timeout + retry button bhi hai.
 *  - v2.1 (20 Nov 2026): PASTE-PROOF fix — Apps Script editor me paste
 *    karne par panel ke code se backslash ghayab ho jate hain, jis se
 *    panel ka script toot jata tha aur loading par atka rehta tha. Is
 *    liye POORI file me ab KOI backslash nahi hai: onclick handlers ki
 *    jagah data-act + event delegation hai, aur waNum regex ki bajaye
 *    digit-filter loop hai. Panel me comments bhi nahi hain (paste
 *    unhe bhi mita deta hai). Server code me pehle se koi backslash
 *    nahi tha, is liye API hamesha sahi chali.
 *  - v3 (21 Nov 2026): professional SaaS dashboard — revenue settings
 *    (Akbar khud prices set karta hai, koi price hardcode nahi), activity
 *    feed (nayi "Activity" tab), renewals timeline, CSV export aur client
 *    filters. Sab naya code bhi backslash-free hai (v2.1 wala rule).
 *  - Data: "Agri Mall POS Licenses" Google Sheet (aap ke account me rehti
 *    hai). Script usi sheet se bound ho to wahi use hoti hai, warna naam
 *    se dhoond kar — na mile to nayi bana leta hai.
 *
 * Key format: ASPOS-XXXX-XXXX-XXXX-XXXX — 4th group pehle 3 ka checksum
 * hai (yehi algorithm app me bhi hai: modules/license.js). Koi trial nahi.
 * Types: "year" (activation + 365 din) aur "lifetime" (koi expiry nahi).
 * Expiry par app ki billing band ho jati hai, purana data dikhta rehta hai.
 *
 * Koi kharcha nahi: Apps Script + Sheets dono free hain, koi API key ya
 * Client ID nahi chahiye.
 */

var SHEET_NAME = 'Agri Mall POS Licenses';
var TAB_NAME = 'Licenses';
var HEADERS = ['key', 'type', 'status', 'shopName', 'owner', 'phone', 'machineId', 'activatedAt', 'expiresAt', 'lastCheck', 'notes'];
var COLS = { key: 1, type: 2, status: 3, shopName: 4, owner: 5, phone: 6, machineId: 7, activatedAt: 8, expiresAt: 9, lastCheck: 10, notes: 11 };
var KEY_ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
var YEAR_MS = 365 * 86400000;
var ACT_TAB_NAME = 'Activity';
var ACT_HEADERS = ['time', 'action', 'shopName', 'key', 'detail'];
var SETTINGS_PROP = 'SETTINGS';

/* ---------------- key format + checksum (app se match karta hai) ---------------- */
function keyChecksum_(first12) {
  var h = 7;
  for (var i = 0; i < first12.length; i++) { h = (h * 31 + first12.charCodeAt(i)) % 1000003; }
  var out = '', n = h;
  for (var j = 0; j < 4; j++) { out += KEY_ALPH[n % 32]; n = Math.floor(n / 32); }
  return out;
}
function makeKey_() {
  var s = '';
  for (var i = 0; i < 12; i++) s += KEY_ALPH[Math.floor(Math.random() * KEY_ALPH.length)];
  return 'ASPOS-' + s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8, 12) + '-' + keyChecksum_(s);
}
function keyFormatValid_(key) {
  return /^ASPOS-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key || '');
}

/* ---------------- sheet access ---------------- */
function getSpreadsheet_() {
  var ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }
  if (ss) return ss;
  var files = DriveApp.getFilesByName(SHEET_NAME);
  if (files.hasNext()) return SpreadsheetApp.open(files.next());
  return SpreadsheetApp.create(SHEET_NAME);
}
function getSheet_() {
  var ss = getSpreadsheet_();
  var sh = ss.getSheetByName(TAB_NAME);
  if (!sh) {
    sh = ss.insertSheet(TAB_NAME);
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
  }
  return sh;
}
function findRow_(key) {
  var data = getSheet_().getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0] || '').toUpperCase().trim() === key) return { row: i + 1, values: data[i] };
  }
  return null;
}
function updateRow_(rowNum, fields) {
  var sh = getSheet_();
  for (var k in fields) {
    if (COLS[k]) sh.getRange(rowNum, COLS[k]).setValue(fields[k] == null ? '' : fields[k]);
  }
}
function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------------- license API (POS app calls this) ---------------- */
function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents);
    if (req.action === 'activate') out = apiActivate(req);
    else if (req.action === 'check') out = apiCheck(req);
    else if (req.action === 'admin') out = adminApi_(req);
    else out = { ok: false, error: 'Unknown action: ' + req.action };
  } catch (err) {
    out = { ok: false, error: 'Server error: ' + err };
  }
  return jsonOut_(out);
}

/* ---------------- admin API (panel fetch POST karta hai: action=admin) ----------------
   Panel google.script.run use NAHI karta (wo har browser me khaali page deta
   tha) — yehi doPost endpoint use hota hai jo license API ke liye test shuda
   hai. Har op ke liye passcode body me aata hai (state/setPasscode ke ilawa). */
function adminApi_(req) {
  var op = req.op || '';
  var pass = req.passcode || '';
  if (op === 'state') return adminState();
  if (op === 'setPasscode') return adminSetPasscode(req.newPass);
  if (op === 'login') return adminLogin(pass);
  if (op === 'changePasscode') return adminChangePasscode(req.oldPass, req.newPass);
  if (op === 'list') return adminList(pass);
  if (op === 'issue') return adminIssue(pass, req.data);
  if (op === 'revoke') return adminRevoke(pass, req.key);
  if (op === 'extend') return adminExtend(pass, req.key);
  if (op === 'resetMachine') return adminResetMachine(pass, req.key);
  if (op === 'delete') return adminDelete(pass, req.key);
  if (op === 'getSettings') return adminGetSettings(pass);
  if (op === 'saveSettings') return adminSaveSettings(pass, req.data);
  if (op === 'activity') return adminActivity(pass);
  return { ok: false, error: 'Unknown admin op: ' + op };
}

function apiActivate(req) {
  var key = String(req.key || '').toUpperCase().trim();
  if (!keyFormatValid_(key)) return { ok: false, error: 'Key ka format ghalat hai.' };
  var row = findRow_(key);
  if (!row) return { ok: false, error: 'Ye key nahi mili — key dobara check karein ya Akbar se rabta karein.' };
  var v = row.values;
  var status = v[2];
  if (status === 'revoked') return { ok: false, status: 'revoked', error: 'Ye license revoke ho gayi hai.' };
  if (status === 'active') {
    // Dobara activation (reinstall): usi PC par OK, doosre PC par mana.
    if (v[1] !== 'lifetime' && v[8] && Number(v[8]) < Date.now())
      return { ok: false, status: 'expired', type: v[1], expiresAt: Number(v[8]), error: 'License expire ho gayi hai.' };
    if (v[6] && v[6] !== String(req.machineId || ''))
      return { ok: false, error: 'Ye key doosre computer par activate hai — Akbar se PC reset karwayein.' };
    return { ok: true, type: v[1], activatedAt: Number(v[7] || 0), expiresAt: v[8] ? Number(v[8]) : null };
  }
  // status 'issued' -> pehli activation
  var now = Date.now();
  var exp = v[1] === 'lifetime' ? null : now + YEAR_MS;
  updateRow_(row.row, { status: 'active', machineId: String(req.machineId || ''), activatedAt: now, expiresAt: exp, lastCheck: now });
  logActivity_('activated', v[3] || '', key, '');
  return { ok: true, type: v[1], activatedAt: now, expiresAt: exp };
}

function apiCheck(req) {
  var key = String(req.key || '').toUpperCase().trim();
  var row = findRow_(key);
  if (!row) return { ok: false, error: 'Key nahi mili.' };
  var v = row.values;
  if (v[2] === 'revoked') return { ok: false, status: 'revoked', error: 'License revoke ho gayi hai.' };
  if (v[2] === 'issued') return { ok: false, error: 'Key abhi activate nahi hui.' };
  if (v[6] && v[6] !== String(req.machineId || ''))
    return { ok: false, error: 'Ye key doosre computer par activate hai.' };
  if (v[1] !== 'lifetime' && v[8] && Number(v[8]) < Date.now())
    return { ok: false, status: 'expired', type: v[1], expiresAt: Number(v[8]), error: 'License expire ho gayi hai.' };
  var upd = { lastCheck: Date.now() };
  if (!v[6] && req.machineId) upd.machineId = String(req.machineId); // PC reset ke baad dobara bind
  updateRow_(row.row, upd);
  var daysLeft = v[1] === 'lifetime' ? null : Math.ceil((Number(v[8]) - Date.now()) / 86400000);
  return { ok: true, status: 'active', type: v[1], expiresAt: v[8] ? Number(v[8]) : null, daysLeft: daysLeft };
}

/* ---------------- admin functions (adminApi_ inhe call karta hai) ---------------- */
function adminState() {
  return { passcodeSet: !!PropertiesService.getScriptProperties().getProperty('ADMIN_PASSCODE') };
}
function adminSetPasscode(pass) {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('ADMIN_PASSCODE')) return { ok: false, error: 'Passcode pehle se set hai.' };
  if (!pass || String(pass).length < 4) return { ok: false, error: 'Passcode kam az kam 4 harf ka ho.' };
  props.setProperty('ADMIN_PASSCODE', String(pass));
  return { ok: true };
}
function adminCheckPass_(pass) {
  var saved = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSCODE');
  return !!saved && String(pass) === saved;
}
function adminLogin(pass) { return { ok: adminCheckPass_(pass) }; }
function adminChangePasscode(oldPass, newPass) {
  if (!adminCheckPass_(oldPass)) return { ok: false, error: 'Purana passcode ghalat hai.' };
  if (!newPass || String(newPass).length < 4) return { ok: false, error: 'Naya passcode kam az kam 4 harf ka ho.' };
  PropertiesService.getScriptProperties().setProperty('ADMIN_PASSCODE', String(newPass));
  return { ok: true };
}
// Passcode bhool jayein to: Apps Script editor me is function ko select kar ke
// Run dabayein — passcode delete ho jayega, panel dobara naya banane ko kahega.
function resetAdminPasscode() {
  PropertiesService.getScriptProperties().deleteProperty('ADMIN_PASSCODE');
}
function adminList(pass) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var data = getSheet_().getDataRange().getValues();
  var clients = [];
  var now = Date.now();
  for (var i = 1; i < data.length; i++) {
    var v = data[i];
    if (!v[0]) continue;
    var status = v[2];
    var daysLeft = null;
    if (status === 'active' && v[1] !== 'lifetime' && v[8]) {
      daysLeft = Math.ceil((Number(v[8]) - now) / 86400000);
      if (daysLeft < 0) status = 'expired';
    }
    clients.push({
      key: v[0], type: v[1], status: status,
      shopName: v[3] || '', owner: v[4] || '', phone: v[5] || '',
      machineBound: !!v[6],
      activatedAt: v[7] ? Number(v[7]) : null,
      expiresAt: v[8] ? Number(v[8]) : null,
      lastCheck: v[9] ? Number(v[9]) : null,
      daysLeft: daysLeft, notes: v[10] || ''
    });
  }
  return { ok: true, clients: clients };
}
function adminIssue(pass, data) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var shop = String((data && data.shopName) || '').trim();
  if (!shop) return { ok: false, error: 'Shop Name zaroori hai.' };
  var type = (data && data.type === 'lifetime') ? 'lifetime' : 'year';
  var key = makeKey_();
  while (findRow_(key)) key = makeKey_(); // collision (tareeban namumkin)
  getSheet_().appendRow([key, type, 'issued', shop,
    String(data.owner || '').trim(), String(data.phone || '').trim(),
    '', '', '', '', String(data.notes || '').trim()]);
  logActivity_('issued', shop, key, type === 'lifetime' ? 'Lifetime' : '1-Year');
  return { ok: true, key: key };
}
function adminRevoke(pass, key) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var row = findRow_(String(key || '').toUpperCase().trim());
  if (!row) return { ok: false, error: 'Key nahi mili.' };
  if (row.values[2] === 'revoked') return { ok: false, error: 'Ye license pehle se revoke hai.' };
  updateRow_(row.row, { status: 'revoked' });
  logActivity_('revoked', row.values[3] || '', key, '');
  return { ok: true };
}
function adminExtend(pass, key) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var row = findRow_(String(key || '').toUpperCase().trim());
  if (!row) return { ok: false, error: 'Key nahi mili.' };
  if (row.values[2] === 'revoked') return { ok: false, error: 'Revoke hui license extend nahi hoti.' };
  if (row.values[1] === 'lifetime') return { ok: false, error: 'Lifetime license hai — extend ki zaroorat nahi.' };
  if (row.values[2] === 'issued') return { ok: false, error: 'Key abhi activate nahi hui — pehle client activate kare, phir extend hogi.' };
  var now = Date.now();
  var exp = Math.max(Number(row.values[8] || 0), now) + YEAR_MS;
  updateRow_(row.row, { expiresAt: exp, lastCheck: now });
  logActivity_('extended', row.values[3] || '', key, 'nayi expiry ' + fmtDate_(exp));
  return { ok: true, expiresAt: exp };
}
function adminResetMachine(pass, key) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var row = findRow_(String(key || '').toUpperCase().trim());
  if (!row) return { ok: false, error: 'Key nahi mili.' };
  if (row.values[2] === 'issued') return { ok: false, error: 'Key abhi activate nahi hui.' };
  updateRow_(row.row, { machineId: '' });
  logActivity_('pc-reset', row.values[3] || '', key, '');
  return { ok: true };
}
function adminDelete(pass, key) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var row = findRow_(String(key || '').toUpperCase().trim());
  if (!row) return { ok: false, error: 'Key nahi mili.' };
  getSheet_().deleteRow(row.row);
  logActivity_('deleted', row.values[3] || '', key, '');
  return { ok: true };
}

/* ---------------- v3: revenue settings + activity feed ----------------
   Settings: { priceYear, priceLifetime } — Akbar panel me khud likhta hai,
   koi price code me hardcode nahi hai. Script Properties me JSON string
   ke tor par save hoti hain. Activity: har bara kaam (issue / activate /
   revoke / extend / PC reset / delete) "Activity" tab me likha jata hai. */
function readSettings_() {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(SETTINGS_PROP);
    if (!raw) return { priceYear: null, priceLifetime: null };
    var s = JSON.parse(raw);
    return {
      priceYear: (s.priceYear == null || s.priceYear === '') ? null : Number(s.priceYear),
      priceLifetime: (s.priceLifetime == null || s.priceLifetime === '') ? null : Number(s.priceLifetime)
    };
  } catch (e) { return { priceYear: null, priceLifetime: null }; }
}
function adminGetSettings(pass) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  return { ok: true, settings: readSettings_() };
}
function adminSaveSettings(pass, data) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var s = { priceYear: null, priceLifetime: null };
  if (data) {
    if (data.priceYear != null && data.priceYear !== '') {
      var y = Number(data.priceYear);
      if (isNaN(y) || y < 0) return { ok: false, error: '1-Year price sahi number mein likhein.' };
      s.priceYear = y;
    }
    if (data.priceLifetime != null && data.priceLifetime !== '') {
      var l = Number(data.priceLifetime);
      if (isNaN(l) || l < 0) return { ok: false, error: 'Lifetime price sahi number mein likhein.' };
      s.priceLifetime = l;
    }
  }
  PropertiesService.getScriptProperties().setProperty(SETTINGS_PROP, JSON.stringify(s));
  return { ok: true, settings: s };
}
function getActivitySheet_() {
  var ss = getSpreadsheet_();
  var sh = ss.getSheetByName(ACT_TAB_NAME);
  if (!sh) {
    sh = ss.insertSheet(ACT_TAB_NAME);
    sh.appendRow(ACT_HEADERS);
    sh.setFrozenRows(1);
  }
  return sh;
}
function logActivity_(action, shopName, key, detail) {
  try {
    getActivitySheet_().appendRow([Date.now(), action, shopName || '', key || '', detail || '']);
  } catch (e) { }
}
function fmtDate_(ms) {
  if (!ms) return '';
  var d = new Date(Number(ms));
  return d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear();
}
function adminActivity(pass) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var sh = getSpreadsheet_().getSheetByName(ACT_TAB_NAME);
  if (!sh) return { ok: true, activity: [] };
  var data = sh.getDataRange().getValues();
  var out = [];
  for (var i = data.length - 1; i >= 1 && out.length < 30; i--) {
    var v = data[i];
    if (!v[0] && !v[1]) continue;
    out.push({ time: Number(v[0]) || 0, action: v[1] || '', shopName: v[2] || '', key: v[3] || '', detail: v[4] || '' });
  }
  return { ok: true, activity: out };
}

/* ---------------- web app entry: ping (health check) ya admin panel ---------------- */
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || '';
  if (action === 'ping') {
    return jsonOut_({ ok: true, service: 'agri-mall-pos-license', time: Date.now() });
  }
  return HtmlService.createHtmlOutput(PANEL_HTML)
    .setTitle('Agri Mall POS — License Admin');
}

/* ---------------- admin panel page (Akbar ke liye) ----------------
   NOTE: is template literal ke andar backtick (`) ya ${...} use NA karein. */
var PANEL_HTML = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agri Mall POS — License Admin</title>
<style>
  *{box-sizing:border-box} body{margin:0;font-family:Arial,sans-serif;background:#EDF2ED;color:#10231A}
  .wrap{max-width:960px;margin:0 auto;padding:16px}
  h1{font-size:20px;color:#0E5C3F} h2{font-size:16px;color:#0E5C3F;margin:18px 0 8px}
  .card{background:#fff;border-radius:12px;padding:16px;margin-bottom:14px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
  label{display:block;font-size:13px;color:#64748B;margin:8px 0 4px}
  input,select{width:100%;padding:10px;border:1px solid #CBD5CB;border-radius:8px;font-size:15px}
  .btn{display:inline-block;padding:10px 16px;border:0;border-radius:8px;font-size:15px;font-weight:700;cursor:pointer}
  .btn-green{background:#15803D;color:#fff} .btn-blue{background:#2563EB;color:#fff}
  .btn-amber{background:#D97706;color:#fff} .btn-red{background:#DC2626;color:#fff}
  .btn-ghost{background:#E2E8E2;color:#10231A}
  .btn-sm{padding:6px 10px;font-size:13px;margin:2px}
  .tblwrap{overflow-x:auto}
  table{width:100%;border-collapse:collapse;font-size:14px}
  th,td{padding:8px;border-bottom:1px solid #E2E8E2;text-align:left;white-space:nowrap}
  th{color:#64748B;font-size:12px}
  .badge{display:inline-block;padding:3px 8px;border-radius:20px;font-size:12px;font-weight:700}
  .b-active{background:#DCFCE7;color:#166534} .b-issued{background:#E2E8E2;color:#475569}
  .b-expired{background:#FEE2E2;color:#991B1B} .b-revoked{background:#450A0A;color:#FECACA}
  .hidden{display:none!important}
  .keybox{background:#F0FDF4;border:1px solid #86EFAC;border-radius:10px;padding:12px;font-size:17px;font-weight:700;word-break:break-all}
  .small{font-size:13px;color:#64748B}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}
  .kpi-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
  .kpi{background:#F8FAF8;border-left:5px solid #15803D;border-radius:10px;padding:12px}
  .kpi .num{font-size:28px;font-weight:700;line-height:1.1}
  .kpi .lbl{font-size:12px;color:#64748B;margin-top:4px}
  .kpi.red{border-color:#DC2626} .kpi.red .num{color:#991B1B}
  .kpi.amber{border-color:#D97706} .kpi.amber .num{color:#92400E}
  .kpi.gold{border-color:#D97706}
  .kpi.grey{border-color:#94A3B8}
  .alert-row{display:flex;gap:10px;align-items:center;justify-content:space-between;background:#FEF2F2;border:1px solid #FECACA;border-radius:10px;padding:10px 12px;margin-bottom:8px;flex-wrap:wrap}
  .alert-row.amber{background:#FFFBEB;border-color:#FDE68A}
  .alert-row .nm{font-weight:700}
  .alert-row .dt{font-size:13px;color:#64748B}
  .legend{display:flex;gap:14px;flex-wrap:wrap;font-size:13px;margin-top:8px}
  .dot{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:5px;vertical-align:-1px}
  .hbar{margin-bottom:8px}
  .hbar .hlabel{display:flex;justify-content:space-between;font-size:13px;margin-bottom:3px}
  .hbar .track{height:14px;background:#E2E8E2;border-radius:7px;overflow:hidden}
  .hbar .fill{height:100%;border-radius:7px}
  @media(max-width:600px){.grid{grid-template-columns:1fr}.kpi-grid{grid-template-columns:1fr 1fr}}
</style></head>
<body><div class="wrap">
<h1>🔑 Agri Mall POS — License Admin</h1>

<div id="login-view" class="card">
  <div id="login-loading">
    <h2>Server se rabta ho raha hai…</h2>
    <p class="small">Zara ruken — admin panel load ho raha hai.</p>
  </div>
  <div id="login-error" class="hidden">
    <h2>Server se rabta nahi ho raha</h2>
    <p class="small" id="login-error-text"></p>
    <button class="btn btn-green" style="margin-top:12px" onclick="init()">Dobara koshish karein</button>
  </div>
  <div id="login-first" class="hidden">
    <h2>Pehli dafa — Admin Passcode banayein</h2>
    <p class="small">Ye passcode sirf aap ko pata hoga. Is se admin panel khulta hai.</p>
    <label>Naya passcode (kam az kam 4 harf)</label><input id="np1" type="password">
    <label>Dobara likhein</label><input id="np2" type="password">
    <button class="btn btn-green" style="margin-top:12px" onclick="setPass()">Passcode Save Karein</button>
  </div>
  <div id="login-normal" class="hidden">
    <h2>Admin Login</h2>
    <label>Passcode</label><input id="pass" type="password" onkeydown="if(event.key==='Enter')doLogin()">
    <button class="btn btn-green" style="margin-top:12px" onclick="doLogin()">Login</button>
  </div>
  <p class="small" id="login-msg"></p>
</div>

<div id="main-view" class="hidden">
  <div class="card">
    <h2 style="margin-top:0">📊 Dashboard</h2>
    <div class="kpi-grid" id="kpi-row"></div>
    <p class="small" id="rev-hint"></p>
  </div>

  <div class="card" id="alerts-card">
    <h2 style="margin-top:0">⚠️ Alerts</h2>
    <div id="alerts-list"></div>
  </div>

  <div class="card">
    <h2 style="margin-top:0">📈 Activations — Aakhri 6 Maah</h2>
    <div id="chart-month"></div>
  </div>

  <div class="card">
    <div class="grid">
      <div>
        <h2 style="margin-top:0">License Type</h2>
        <div id="chart-donut"></div>
        <div class="legend" id="donut-legend"></div>
      </div>
      <div>
        <h2 style="margin-top:0">Status</h2>
        <div id="chart-status"></div>
      </div>
    </div>
  </div>

  <div class="card" id="remind-card">
    <h2 style="margin-top:0">🔔 Renewal Reminders (8–30 din)</h2>
    <p class="small">Har client ka WhatsApp button alag hai — message khud bhejein, koi auto-send nahi hota. 7 din ya kam walon ke liye Alerts upar dekhein.</p>
    <div id="remind-list"></div>
  </div>

  <div class="card" id="renewals-card">
    <h2 style="margin-top:0">📅 Renewals Timeline</h2>
    <div id="renewals-list"></div>
  </div>

  <div class="card" id="activity-card">
    <h2 style="margin-top:0">📋 Activity</h2>
    <div id="activity-list"></div>
  </div>

  <div class="card">
    <h2>Nayi License Key banayein</h2>
    <div class="grid">
      <div><label>Shop Name *</label><input id="f-shop" placeholder="e.g. Ahmed Agro Traders"></div>
      <div><label>Owner Name</label><input id="f-owner" placeholder="e.g. Ahmed Khan"></div>
      <div><label>Phone (WhatsApp)</label><input id="f-phone" placeholder="0300-1234567"></div>
      <div><label>License Type</label><select id="f-type"><option value="year">1-Year</option><option value="lifetime">Lifetime</option></select></div>
    </div>
    <label>Notes (optional)</label><input id="f-notes" placeholder="e.g. advance paid">
    <button class="btn btn-green" style="margin-top:12px" onclick="issueKey()">Key banayein</button>
    <div id="newkey" class="hidden" style="margin-top:12px">
      <div class="keybox" id="newkey-text"></div>
      <div style="margin-top:8px">
        <button class="btn btn-blue btn-sm" onclick="copyKey()">Copy Key</button>
        <button class="btn btn-green btn-sm" onclick="waKey()">WhatsApp par bhejein</button>
      </div>
    </div>
  </div>

  <div class="card">
    <h2>Settings — Prices</h2>
    <p class="small">Apni license prices yahan likhein — ye sirf dashboard ke revenue hisaab ke liye hain. Khaali chhor dein to revenue nahi dikhega.</p>
    <div class="grid">
      <div><label>1-Year price (Rs)</label><input id="s-year" type="number" min="0" placeholder="Rs mein likhein"></div>
      <div><label>Lifetime price (Rs)</label><input id="s-life" type="number" min="0" placeholder="Rs mein likhein"></div>
    </div>
    <button class="btn btn-green" style="margin-top:12px" onclick="saveSettings()">Prices Save Karein</button>
    <p class="small" id="settings-msg"></p>
  </div>

  <div class="card">
    <h2>Clients (<span id="ccount">0</span>)</h2>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <input id="search" placeholder="Shop / owner / key se dhoondein..." oninput="render()" style="flex:1;min-width:200px">
      <button class="btn btn-ghost" onclick="load()">↻ Refresh</button>
      <button class="btn btn-ghost" onclick="changePass()">Passcode badlein</button>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
      <select id="f-status" onchange="render()" style="flex:1;min-width:140px">
        <option value="">Status: Sab</option>
        <option value="active">Active</option>
        <option value="issued">Issued</option>
        <option value="expired">Expired</option>
        <option value="revoked">Revoked</option>
      </select>
      <select id="f-type-filter" onchange="render()" style="flex:1;min-width:140px">
        <option value="">Type: Sab</option>
        <option value="year">1-Year</option>
        <option value="lifetime">Lifetime</option>
      </select>
      <button class="btn btn-ghost" onclick="downloadCSV()">CSV download karein</button>
    </div>
    <div class="tblwrap" style="margin-top:10px"><table>
      <tr><th>Shop</th><th>Owner / Phone</th><th>Key</th><th>Type</th><th>Status</th><th>Expiry</th><th>Din baaki</th><th>PC</th><th>Action</th></tr>
      <tbody id="rows"></tbody>
    </table></div>
    <p class="small" id="list-msg"></p>
  </div>
</div>
</div>
<script>
var PASS = '';
var CLIENTS = [];
var SETTINGS = { priceYear: null, priceLifetime: null };
var ACTIVITY = [];
var LAST_KEY = '';
var LAST_TYPE = '';
var LAST_PHONE = '';
var API_URL = 'https://script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec';
function el(id){ return document.getElementById(id); }
function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function fmtDate(ms){ if(!ms) return '—'; var d = new Date(Number(ms)); return d.getDate() + '/' + (d.getMonth()+1) + '/' + d.getFullYear(); }
function fail(e){ alert('Error: ' + (e && e.message ? e.message : e)); }
function api(op, params, ok, onErr){
  var body = { action: 'admin', op: op, passcode: PASS };
  var p = params || {};
  for (var k in p) body[k] = p[k];
  var done = false;
  var errFn = onErr || fail;
  var timer = setTimeout(function(){
    if (done) return; done = true;
    errFn({ message: 'Server se jawab nahi aaya (15 second timeout) — internet check kar ke dobara koshish karein.' });
  }, 15000);
  fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) })
    .then(function(r){ return r.json(); })
    .then(function(res){ if (done) return; done = true; clearTimeout(timer); ok(res); })
    .catch(function(e){ if (done) return; done = true; clearTimeout(timer); errFn(e); });
}
function init(){
  el('login-first').classList.add('hidden');
  el('login-normal').classList.add('hidden');
  el('login-error').classList.add('hidden');
  el('login-loading').classList.remove('hidden');
  el('login-msg').textContent = '';
  api('state', {}, function(r){
    el('login-loading').classList.add('hidden');
    if(r.passcodeSet){ el('login-normal').classList.remove('hidden'); el('pass').focus(); }
    else { el('login-first').classList.remove('hidden'); el('np1').focus(); }
  }, function(e){
    el('login-loading').classList.add('hidden');
    el('login-error-text').textContent = 'Error: ' + (e && e.message ? e.message : e);
    el('login-error').classList.remove('hidden');
  });
}
function setPass(){
  var a = el('np1').value, b = el('np2').value;
  if(a.length < 4){ el('login-msg').textContent = 'Passcode kam az kam 4 harf ka ho.'; return; }
  if(a !== b){ el('login-msg').textContent = 'Dono passcode same nahi hain.'; return; }
  api('setPasscode', { newPass: a }, function(r){
    if(!r.ok){ el('login-msg').textContent = r.error; return; }
    PASS = a;
    el('login-view').classList.add('hidden');
    el('main-view').classList.remove('hidden');
    load();
  });
}
function doLogin(){
  var p = el('pass').value;
  api('login', { passcode: p }, function(r){
    if(!r.ok){ el('login-msg').textContent = 'Ghalat passcode.'; return; }
    PASS = p;
    el('login-view').classList.add('hidden');
    el('main-view').classList.remove('hidden');
    load();
  });
}
function load(){
  api('list', {}, function(r){
    if(!r.ok){ el('list-msg').textContent = r.error; return; }
    CLIENTS = r.clients || [];
    render();
    renderDashboard();
    renderRenewals();
    loadActivity();
    api('getSettings', {}, function(s){
      if (s.ok && s.settings) { SETTINGS = s.settings; fillSettings(); renderDashboard(); }
    }, function(){});
  });
}
var MONTHS_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function dashStats(){
  var s = { total: CLIENTS.length, active: 0, issued: 0, exp7: 0, exp30: 0, expired: 0, revoked: 0, lifetime: 0, year: 0, actYear: 0, actLife: 0 };
  CLIENTS.forEach(function(c){
    if (c.type === 'lifetime') s.lifetime++; else s.year++;
    if (c.status === 'active') {
      s.active++;
      if (c.type === 'lifetime') s.actLife++; else s.actYear++;
      if (c.daysLeft != null) { if (c.daysLeft <= 7) s.exp7++; if (c.daysLeft <= 30) s.exp30++; }
    }
    else if (c.status === 'issued') s.issued++;
    else if (c.status === 'expired') s.expired++;
    else if (c.status === 'revoked') s.revoked++;
  });
  return s;
}
function kpiCard(num, label, cls){
  return '<div class="kpi ' + (cls || '') + '"><div class="num">' + num + '</div><div class="lbl">' + label + '</div></div>';
}
function monthBuckets(){
  var now = new Date();
  var months = [];
  for (var i = 5; i >= 0; i--) {
    var d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ y: d.getFullYear(), m: d.getMonth(), label: MONTHS_SHORT[d.getMonth()] + ' ' + String(d.getFullYear()).slice(2), count: 0 });
  }
  CLIENTS.forEach(function(c){
    if (!c.activatedAt) return;
    var d = new Date(c.activatedAt);
    for (var j = 0; j < months.length; j++) {
      if (months[j].y === d.getFullYear() && months[j].m === d.getMonth()) { months[j].count++; break; }
    }
  });
  return months;
}
function svgBars(months){
  var max = 0;
  months.forEach(function(m){ if (m.count > max) max = m.count; });
  if (max === 0) max = 1;
  var W = 600, H = 190, base = 160, bw = 60, gap = 40;
  var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" style="max-width:640px" role="img">';
  s += '<line x1="0" y1="' + base + '" x2="' + W + '" y2="' + base + '" stroke="#CBD5CB" stroke-width="1"/>';
  months.forEach(function(m, i){
    var h = Math.round((m.count / max) * 120);
    var x = 20 + i * (bw + gap);
    var y = base - h;
    s += '<rect x="' + x + '" y="' + y + '" width="' + bw + '" height="' + h + '" rx="6" fill="#15803D"/>';
    s += '<text x="' + (x + bw / 2) + '" y="' + (y - 6) + '" text-anchor="middle" font-size="15" font-weight="700" fill="#10231A">' + m.count + '</text>';
    s += '<text x="' + (x + bw / 2) + '" y="' + (base + 20) + '" text-anchor="middle" font-size="13" fill="#64748B">' + m.label + '</text>';
  });
  s += '</svg>';
  return s;
}
function svgDonut(lifetime, year){
  var total = lifetime + year;
  var C = 251.33;
  var lp = total ? (lifetime / total) : 0;
  var ld = (C * lp).toFixed(1);
  var s = '<svg viewBox="0 0 100 100" width="130" height="130" role="img">';
  if (total === 0) {
    s += '<circle cx="50" cy="50" r="40" fill="none" stroke="#E2E8E2" stroke-width="18"/>';
  } else {
    s += '<circle cx="50" cy="50" r="40" fill="none" stroke="#15803D" stroke-width="18"/>';
    if (lifetime > 0) s += '<circle cx="50" cy="50" r="40" fill="none" stroke="#D97706" stroke-width="18" stroke-dasharray="' + ld + ' ' + C + '" transform="rotate(-90 50 50)"/>';
  }
  s += '<text x="50" y="47" text-anchor="middle" font-size="16" font-weight="700" fill="#10231A">' + total + '</text>';
  s += '<text x="50" y="62" text-anchor="middle" font-size="9" fill="#64748B">Clients</text>';
  s += '</svg>';
  return s;
}
function statusBars(s){
  var total = s.total || 1;
  var rows = [
    { label: 'Active', n: s.active, color: '#15803D' },
    { label: 'Issued', n: s.issued, color: '#94A3B8' },
    { label: 'Expired', n: s.expired, color: '#DC2626' },
    { label: 'Revoked', n: s.revoked, color: '#450A0A' }
  ];
  var h = '';
  rows.forEach(function(r){
    var pct = Math.round((r.n / total) * 100);
    h += '<div class="hbar"><div class="hlabel"><span>' + r.label + '</span><b>' + r.n + ' (' + pct + '%)</b></div>' +
      '<div class="track"><div class="fill" style="width:' + pct + '%;background:' + r.color + '"></div></div></div>';
  });
  return h;
}
function shortKey(key){ return String(key || '').slice(0, 14) + '…'; }
function waReminder(key){
  var c = null;
  CLIENTS.forEach(function(x){ if (x.key === key) c = x; });
  if (!c) return;
  var msg;
  if (c.status === 'expired') {
    msg = 'Assalam o Alaikum! Aap ki Agri Mall POS license (' + c.shopName + ') expire ho gayi hai. Renew karne ke liye rabta karein — Akbar Sons Agro Traders.';
  } else {
    msg = 'Assalam o Alaikum! Aap ki Agri Mall POS license (' + c.shopName + ') ' + c.daysLeft + ' din mein expire ho rahi hai (' + fmtDate(c.expiresAt) + '). Renew karne ke liye rabta karein — Akbar Sons Agro Traders.';
  }
  var n = waNum(c.phone);
  window.open('https://wa.me/' + (n ? n : '') + '?text=' + encodeURIComponent(msg), '_blank');
}
function renderDashboard(){
  var s = dashStats();
  el('kpi-row').innerHTML =
    kpiCard(s.total, 'Total Clients', '') +
    kpiCard(s.active, 'Active', '') +
    kpiCard(s.issued, 'Issued (activate nahi hui)', 'grey') +
    kpiCard(s.exp7, '7 din mein expire', 'red') +
    kpiCard(s.exp30, '30 din mein expire', 'amber') +
    kpiCard(s.expired, 'Expired', 'red') +
    kpiCard(s.revoked, 'Revoked', 'grey') +
    kpiCard(s.lifetime, 'Lifetime', 'gold') +
    kpiCard(revenueText(s), 'Projected Revenue (Active)', 'gold');
  el('rev-hint').textContent = (SETTINGS.priceYear == null || SETTINGS.priceLifetime == null)
    ? 'Revenue dekhne ke liye neeche Settings mein 1-Year aur Lifetime price set karein.'
    : '';
  var alerts = CLIENTS.filter(function(c){
    return c.status === 'expired' || (c.status === 'active' && c.daysLeft != null && c.daysLeft <= 7);
  }).sort(function(a, b){ return (a.daysLeft == null ? 999 : a.daysLeft) - (b.daysLeft == null ? 999 : b.daysLeft); });
  var ah = '';
  if (alerts.length === 0) {
    ah = '<p class="small" style="color:#166534">✅ Koi alert nahi — sab licenses theek hain.</p>';
  } else {
    alerts.forEach(function(c){
      var urgent = c.status === 'expired' || c.daysLeft <= 3;
      var txt = c.status === 'expired' ? 'Expire ho gayi (' + fmtDate(c.expiresAt) + ')' : c.daysLeft + ' din baaki — ' + fmtDate(c.expiresAt);
      ah += '<div class="alert-row' + (urgent ? '' : ' amber') + '"><div><div class="nm">' + esc(c.shopName) + '</div>' +
        '<div class="dt">' + esc(shortKey(c.key)) + ' · ' + txt + '</div></div>' +
        '<button class="btn btn-green btn-sm" data-act="waReminder" data-key="' + c.key + '">WhatsApp Reminder</button></div>';
    });
  }
  el('alerts-list').innerHTML = ah;
  el('chart-month').innerHTML = svgBars(monthBuckets());
  el('chart-donut').innerHTML = svgDonut(s.lifetime, s.year);
  el('donut-legend').innerHTML = '<span><span class="dot" style="background:#15803D"></span>1-Year: <b>' + s.year + '</b></span>' +
    '<span><span class="dot" style="background:#D97706"></span>Lifetime: <b>' + s.lifetime + '</b></span>';
  el('chart-status').innerHTML = statusBars(s);
  var rems = CLIENTS.filter(function(c){
    return c.status === 'active' && c.daysLeft != null && c.daysLeft > 7 && c.daysLeft <= 30;
  }).sort(function(a, b){ return a.daysLeft - b.daysLeft; });
  var rh = '';
  if (rems.length === 0) {
    rh = '<p class="small">Koi reminder baaki nahi.</p>';
  } else {
    rems.forEach(function(c){
      rh += '<div class="alert-row amber"><div><div class="nm">' + esc(c.shopName) + '</div>' +
        '<div class="dt">' + esc(shortKey(c.key)) + ' · ' + c.daysLeft + ' din baaki — ' + fmtDate(c.expiresAt) + '</div></div>' +
        '<button class="btn btn-green btn-sm" data-act="waReminder" data-key="' + c.key + '">WhatsApp Reminder</button></div>';
    });
  }
  el('remind-list').innerHTML = rh;
}
function fmtRs(n){
  var s = String(Math.round(n));
  var out = '';
  var c = 0;
  for (var i = s.length - 1; i >= 0; i--) { out = s.charAt(i) + out; c++; if (c === 3 && i > 0) { out = ',' + out; c = 0; } }
  return 'Rs ' + out;
}
function revenueText(s){
  if (SETTINGS.priceYear == null || SETTINGS.priceLifetime == null) return '—';
  return fmtRs(s.actYear * SETTINGS.priceYear + s.actLife * SETTINGS.priceLifetime);
}
function fillSettings(){
  el('s-year').value = SETTINGS.priceYear == null ? '' : SETTINGS.priceYear;
  el('s-life').value = SETTINGS.priceLifetime == null ? '' : SETTINGS.priceLifetime;
}
function saveSettings(){
  var y = el('s-year').value.trim();
  var l = el('s-life').value.trim();
  var data = { priceYear: y === '' ? null : Number(y), priceLifetime: l === '' ? null : Number(l) };
  if ((data.priceYear != null && (isNaN(data.priceYear) || data.priceYear < 0)) ||
      (data.priceLifetime != null && (isNaN(data.priceLifetime) || data.priceLifetime < 0))) {
    el('settings-msg').textContent = 'Price sahi number mein likhein.';
    return;
  }
  api('saveSettings', { data: data }, function(r){
    if(!r.ok){ el('settings-msg').textContent = r.error; return; }
    SETTINGS = data;
    el('settings-msg').textContent = 'Prices save ho gayi.';
    renderDashboard();
  });
}
function loadActivity(){
  api('activity', {}, function(r){
    if(!r.ok){ el('activity-list').innerHTML = '<p class="small">' + esc(r.error) + '</p>'; return; }
    ACTIVITY = r.activity || [];
    renderActivity();
  }, function(){ el('activity-list').innerHTML = '<p class="small">Activity load nahi hui.</p>'; });
}
function actText(a){
  var verbs = { issued: 'key issued', activated: 'license activate hui', revoked: 'license revoke hui', extended: 'license extend hui', 'pc-reset': 'PC reset hua', deleted: 'client delete hua' };
  return verbs[a.action] || a.action;
}
function fmtDateTime(ms){
  if(!ms) return '—';
  var d = new Date(Number(ms));
  var hh = d.getHours();
  var mm = d.getMinutes();
  return d.getDate() + '/' + (d.getMonth()+1) + '/' + d.getFullYear() + ' ' + (hh < 10 ? '0' + hh : hh) + ':' + (mm < 10 ? '0' + mm : mm);
}
function renderActivity(){
  var h = '';
  if (ACTIVITY.length === 0) {
    h = '<p class="small">Abhi koi activity nahi hai.</p>';
  } else {
    ACTIVITY.forEach(function(a){
      h += '<div class="alert-row" style="background:#F8FAF8;border-color:#E2E8E2"><div><div class="nm">' + esc(a.shopName || '—') + '</div>' +
        '<div class="dt">' + esc(actText(a)) + (a.detail ? ' — ' + esc(a.detail) : '') + '</div></div>' +
        '<div class="dt">' + fmtDateTime(a.time) + '</div></div>';
    });
  }
  el('activity-list').innerHTML = h;
}
function renderRenewals(){
  var list = CLIENTS.filter(function(c){
    return c.status === 'active' && c.type !== 'lifetime' && c.daysLeft != null;
  }).sort(function(a, b){ return a.daysLeft - b.daysLeft; });
  var h = '';
  if (list.length === 0) {
    h = '<p class="small">Koi renewal baaki nahi.</p>';
  } else {
    list.forEach(function(c){
      var pct = Math.max(0, Math.min(100, Math.round((c.daysLeft / 365) * 100)));
      var color = c.daysLeft <= 7 ? '#DC2626' : c.daysLeft <= 30 ? '#D97706' : '#15803D';
      h += '<div class="hbar"><div class="hlabel"><span><b>' + esc(c.shopName) + '</b> — ' + c.daysLeft + ' din baaki · ' + fmtDate(c.expiresAt) + '</span></div>' +
        '<div class="track"><div class="fill" style="width:' + pct + '%;background:' + color + '"></div></div></div>';
    });
  }
  el('renewals-list').innerHTML = h;
}
function csvCell(v){
  var s = String(v == null ? '' : v);
  var nl = String.fromCharCode(10);
  var cr = String.fromCharCode(13);
  if (s.indexOf(',') >= 0 || s.indexOf('"') >= 0 || s.indexOf(nl) >= 0 || s.indexOf(cr) >= 0) {
    return '"' + s.split('"').join('""') + '"';
  }
  return s;
}
function buildCSV(list){
  var nl = String.fromCharCode(10);
  var lines = ['Shop,Owner,Phone,Key,Type,Status,Activated,Expiry,Days Left'];
  list.forEach(function(c){
    lines.push([
      csvCell(c.shopName), csvCell(c.owner), csvCell(c.phone), csvCell(c.key),
      csvCell(c.type === 'lifetime' ? 'Lifetime' : '1-Year'),
      csvCell(c.status),
      csvCell(c.activatedAt ? fmtDate(c.activatedAt) : ''),
      csvCell(c.expiresAt ? fmtDate(c.expiresAt) : ''),
      csvCell(c.daysLeft == null ? '' : c.daysLeft)
    ].join(','));
  });
  return lines.join(nl);
}
function downloadCSV(){
  var csv = buildCSV(filteredClients());
  var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'agri-mall-pos-clients.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
}
function filteredClients(){
  var q = (el('search').value || '').toLowerCase();
  var fs = el('f-status').value;
  var ft = el('f-type-filter').value;
  return CLIENTS.filter(function(c){
    if (fs && c.status !== fs) return false;
    if (ft && c.type !== ft) return false;
    if (q) {
      var hay = ((c.shopName||'') + ' ' + (c.owner||'') + ' ' + (c.key||'') + ' ' + (c.phone||'')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
}
function render(){
  var list = filteredClients();
  var rows = '';
  list.forEach(function(c){
    var badge = c.status === 'active' ? 'b-active' : c.status === 'issued' ? 'b-issued' : c.status === 'expired' ? 'b-expired' : 'b-revoked';
    var label = c.status === 'active' ? 'Active' : c.status === 'issued' ? 'Issued' : c.status === 'expired' ? 'Expired' : 'Revoked';
    rows += '<tr><td><b>' + esc(c.shopName) + '</b></td><td>' + esc(c.owner) + '<br><span class="small">' + esc(c.phone) + '</span></td>' +
      '<td style="font-family:monospace;font-size:12px">' + esc(c.key) + '</td>' +
      '<td>' + (c.type === 'lifetime' ? 'Lifetime' : '1-Year') + '</td>' +
      '<td><span class="badge ' + badge + '">' + label + '</span></td>' +
      '<td>' + fmtDate(c.expiresAt) + '</td>' +
      '<td>' + (c.daysLeft == null ? '—' : c.daysLeft) + '</td>' +
      '<td>' + (c.machineBound ? '✓' : '—') + '</td>' +
      '<td><button class="btn btn-green btn-sm" data-act="waClient" data-key="' + c.key + '">WhatsApp</button>' +
      (c.type !== 'lifetime' ? '<button class="btn btn-amber btn-sm" data-act="extendKey" data-key="' + c.key + '">+1 Year</button>' : '') +
      '<button class="btn btn-blue btn-sm" data-act="resetMachine" data-key="' + c.key + '">PC Reset</button>' +
      '<button class="btn btn-red btn-sm" data-act="revokeKey" data-key="' + c.key + '">Revoke</button>' +
      '<button class="btn btn-ghost btn-sm" data-act="deleteKey" data-key="' + c.key + '">Delete</button></td></tr>';
  });
  el('rows').innerHTML = rows || '<tr><td colspan="9" class="small">Koi client nahi hai.</td></tr>';
  el('ccount').textContent = list.length;
}
function issueKey(){
  var shop = el('f-shop').value.trim();
  if(!shop){ alert('Shop Name zaroori hai.'); return; }
  var data = { shopName: shop, owner: el('f-owner').value.trim(), phone: el('f-phone').value.trim(), type: el('f-type').value, notes: el('f-notes').value.trim() };
  api('issue', { data: data }, function(r){
    if(!r.ok){ alert(r.error); return; }
    LAST_KEY = r.key; LAST_TYPE = data.type; LAST_PHONE = data.phone;
    el('newkey-text').textContent = r.key + ' (' + (data.type === 'lifetime' ? 'Lifetime' : '1-Year') + ')';
    el('newkey').classList.remove('hidden');
    el('f-shop').value = ''; el('f-owner').value = ''; el('f-phone').value = ''; el('f-notes').value = '';
    load();
  });
}
function copyKey(){
  var t = LAST_KEY;
  if(navigator.clipboard && navigator.clipboard.writeText){ navigator.clipboard.writeText(t).then(function(){ alert('Key copy ho gayi.'); }); }
  else { prompt('Key copy karein:', t); }
}
function waNum(phone){
  var s = String(phone || ''), d = '';
  for (var i = 0; i < s.length; i++){ var ch = s.charAt(i); if (ch >= '0' && ch <= '9') d += ch; }
  if(d.indexOf('92') === 0) return d;
  if(d.charAt(0) === '0') return '92' + d.slice(1);
  if(d.length === 10 && d.charAt(0) === '3') return '92' + d;
  return d;
}
function waText(key, type){
  return 'Assalam o Alaikum! Aap ki Agri Mall POS license key ye hai: ' + key + ' (' + (type === 'lifetime' ? 'Lifetime' : '1-Year') + '). App kholein, ye key dalein aur Activate dabayein. Koi masla ho to rabta karein — Akbar Sons Agro Traders.';
}
function waKey(){
  var n = waNum(LAST_PHONE);
  var url = 'https://wa.me/' + (n ? n : '') + '?text=' + encodeURIComponent(waText(LAST_KEY, LAST_TYPE));
  window.open(url, '_blank');
}
function waClient(key){
  var c = null;
  CLIENTS.forEach(function(x){ if(x.key === key) c = x; });
  if(!c) return;
  var n = waNum(c.phone);
  var url = 'https://wa.me/' + (n ? n : '') + '?text=' + encodeURIComponent(waText(c.key, c.type));
  window.open(url, '_blank');
}
function extendKey(key){
  if(!confirm('Is license ko 1 saal extend karein?')) return;
  api('extend', { key: key }, function(r){ if(!r.ok) alert(r.error); else { alert('Extend ho gayi — nayi expiry: ' + fmtDate(r.expiresAt)); load(); } });
}
function resetMachine(key){
  if(!confirm('Is client ka PC reset karein? (Naye computer par activate ho jayegi)')) return;
  api('resetMachine', { key: key }, function(r){ if(!r.ok) alert(r.error); else { alert('PC reset ho gaya.'); load(); } });
}
function revokeKey(key){
  if(!confirm('Is license ko REVOKE karein? Client ki app band ho jayegi.')) return;
  api('revoke', { key: key }, function(r){ if(!r.ok) alert(r.error); else load(); });
}
function deleteKey(key){
  if(!confirm('Is client ko delete karein? Ye wapas nahi aayega.')) return;
  api('delete', { key: key }, function(r){ if(!r.ok) alert(r.error); else load(); });
}
function changePass(){
  var oldP = prompt('Purana passcode likhein:');
  if(oldP == null) return;
  var np = prompt('Naya passcode likhein (kam az kam 4 harf):');
  if(np == null) return;
  api('changePasscode', { oldPass: oldP, newPass: np }, function(r){
    if(!r.ok){ alert(r.error); return; }
    PASS = np;
    alert('Passcode badal gaya.');
  });
}
function onPanelClick(ev){
  var t = ev.target;
  var b = t && t.closest ? t.closest('[data-act]') : null;
  if(!b) return;
  var act = b.getAttribute('data-act');
  var key = b.getAttribute('data-key');
  if(act === 'waReminder') waReminder(key);
  else if(act === 'waClient') waClient(key);
  else if(act === 'extendKey') extendKey(key);
  else if(act === 'resetMachine') resetMachine(key);
  else if(act === 'revokeKey') revokeKey(key);
  else if(act === 'deleteKey') deleteKey(key);
}
document.addEventListener('click', onPanelClick);
init();
</script>
</body></html>`;
