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
 *    client list, nayi key banana, revoke / extend / convert to lifetime / PC reset / delete.
 *  - VIP dashboard (20 Nov 2026): KPI cards, graphs (activations, type
 *    donut, status bars), expiry alerts aur WhatsApp renewal reminders —
 *    sab adminList() ke data se, koi naya server call nahi.
 *  - v2 (20 Nov 2026): admin panel ab google.script.run ki bajaye seedha
 *    isi /exec URL ko fetch POST karta hai (doPost action=admin) — pehla
 *    tareeqa har browser me khaali page dikhata tha (login form kabhi load
 *    nahi hota tha), naya tareeqa license API jaisa hai jo test shuda hai.
 *    Panel me loading message + 60s timeout + retry button bhi hai.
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
 *  - v1.2.0 (22 Nov 2026): professional polish — top header bar (logo +
 *    title), section nav, refined KPI cards; nayi cheezein: Settings me
 *    passcode change form, revenue-by-month chart, client detail view
 *    (row par click), activity CSV export. Key prefix AMPOS ho gaya.
 *  - v1.3.0 (22 Nov 2026): central sync — license server hi sync server
 *    hai (syncPush/syncPull, har shop ki apni spreadsheet Akbar ki Drive
 *    me, SyncRegistry tab, syncSeq CAS + script lock); 2 devices per key
 *    (PC + phone); admin panel me Last Sync column + device count.
 *  - v1.3.0 audit fixes (22 Nov 2026): _db chunks plain-text format
 *    (formula bug), cosmetic sync writes alag try/catch, unopenable shop
 *    spreadsheet par loud fail (registry overwrite nahi), admin login
 *    brute-force lockout (5 fails = 15 min), panel 60s timeout +
 *    issue/extend re-check, syncPush DB validation, _db chunks sort,
 *    adminDelete registry cleanup, revenue me expired clients, CSV
 *    UTF-8 BOM, API_URL live deployment se, setPasscode guard, apiCheck
 *    device-bind log.
 *  - Data: "Agri Mall POS Licenses" Google Sheet (aap ke account me rehti
 *    hai). Script usi sheet se bound ho to wahi use hoti hai, warna naam
 *    se dhoond kar — na mile to nayi bana leta hai.
 *
 * Key format: AMPOS-XXXX-XXXX-XXXX-XXXX — 4th group pehle 3 ka checksum
 * hai (yehi algorithm app me bhi hai: modules/license.js). Koi trial nahi.
 * Types: "year" (activation + 365 din) aur "lifetime" (koi expiry nahi).
 * Expiry par app ki billing band ho jati hai, purana data dikhta rehta hai.
 *
 * Koi kharcha nahi: Apps Script + Sheets dono free hain, koi API key ya
 * Client ID nahi chahiye.
 */

var SHEET_NAME = 'Agri Mall POS Licenses';
var TAB_NAME = 'Licenses';
var HEADERS = ['key', 'type', 'status', 'shopName', 'owner', 'phone', 'machineId', 'activatedAt', 'expiresAt', 'lastCheck', 'notes', 'deviceSeen'];
var COLS = { key: 1, type: 2, status: 3, shopName: 4, owner: 5, phone: 6, machineId: 7, activatedAt: 8, expiresAt: 9, lastCheck: 10, notes: 11, deviceSeen: 12 };
var KEY_ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
var YEAR_MS = 365 * 86400000;
var ACT_TAB_NAME = 'Activity';
var ACT_HEADERS = ['time', 'action', 'shopName', 'key', 'detail'];
var SETTINGS_PROP = 'SETTINGS';
/* Panel ka API endpoint — doGet() isay live deployment URL se badal deta
   hai (ScriptApp.getService().getUrl()); ye sirf fallback hai agar wo
   call fail ho jaye. Panel ke andar window.location se URL nahi liya ja
   sakta — page script.googleusercontent.com iframe me chalta hai, /exec
   URL par nahi. */
var API_URL_DEFAULT = 'https://script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec';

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
  return 'AMPOS-' + s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8, 12) + '-' + keyChecksum_(s);
}
function keyFormatValid_(key) {
  return /^AMPOS-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key || '');
}
/* v1.3.1: checksum validation (same algorithm as the app). The server used
   to do the sheet lookup on any well-formed key; a malformed/forged key
   now fails BEFORE the lookup, on every unauthenticated entry point. */
function keyChecksumValid_(key) {
  if (!keyFormatValid_(key)) return false;
  var parts = key.split('-');
  return keyChecksum_(parts[1] + parts[2] + parts[3]) === parts[4];
}
/* machineId column me comma-separated list hoti hai (2 devices tak — PC + phone) */
function boundList_(v) {
  return String(v || '').split(',').map(function(s) { return s.trim(); }).filter(function(s) { return !!s; });
}
/* v1.3.10: PC aur Mobile alag alag reset (Akbar, 24 Dec 2026).
   machineId column me har entry typed hoti hai: pc:m-uuid ya mobile:m-uuid.
   Purani bina-type entries (sirf m-uuid) type unknown samjhi jati hain aur
   us device ki agli activate/check/sync call par type lag jata hai
   (migration) — purani binding tootti nahi. deviceSeen column me JSON
   hota hai: machineId se aakhri connect ka waqt (ms). */
function parseDevices_(v) {
  return boundList_(v).map(function(s) {
    if (s.indexOf('pc:') === 0) return { id: s.slice(3), type: 'pc' };
    if (s.indexOf('mobile:') === 0) return { id: s.slice(7), type: 'mobile' };
    return { id: s, type: 'unknown' };
  }).filter(function(d) { return !!d.id; });
}
function serializeDevices_(list) {
  return list.map(function(d) { return d.type === 'unknown' ? d.id : d.type + ':' + d.id; }).join(',');
}
function reqDeviceType_(req) {
  var dt = String((req && req.deviceType) || '').toLowerCase().trim();
  return (dt === 'pc' || dt === 'mobile') ? dt : 'unknown';
}
function parseSeen_(v) {
  try { var o = JSON.parse(String(v || '')); return (o && typeof o === 'object') ? o : {}; }
  catch (e) { return {}; }
}
/* Device bind/migrate ka faisla. bound = parseDevices_ list.
   Wapas: { ok, list, changed } ya { ok:false, error }.
   Limit: aik PC + aik Mobile. Unknown entries kul 2 ki had me gin-ti hain
   taake purani app (bina type) ka behaviour na badle. */
function bindDevice_(bound, mid, dtype) {
  if (!mid) return { ok: true, list: bound, changed: false };
  for (var i = 0; i < bound.length; i++) {
    if (bound[i].id === mid) {
      if (bound[i].type === 'unknown' && dtype !== 'unknown') {
        bound[i].type = dtype;
        return { ok: true, list: bound, changed: true };
      }
      return { ok: true, list: bound, changed: false };
    }
  }
  if (dtype !== 'unknown') {
    for (var j = 0; j < bound.length; j++) {
      if (bound[j].type === dtype) {
        return { ok: false, error: dtype === 'pc'
          ? 'PC pehle se active hai — Akbar se PC reset karwayein.'
          : 'Mobile pehle se active hai — Akbar se Mobile reset karwayein.' };
      }
    }
  }
  if (bound.length >= SYNC_MAX_DEVICES)
    return { ok: false, error: '2 devices pehle se active hain — Akbar se device reset karwayein.' };
  bound.push({ id: mid, type: dtype });
  return { ok: true, list: bound, changed: true, added: true };
}
/* Row par device binding + lastSeen likho (sirf jab tabdeeli ho ya seen purana ho). */
function touchDevice_(row, bound, mid) {
  var seen = parseSeen_(row.values[11]);
  var now = Date.now();
  var upd = { machineId: serializeDevices_(bound) };
  if (mid && now - Number(seen[mid] || 0) > 60000) { seen[mid] = now; upd.deviceSeen = JSON.stringify(seen); }
  updateRow_(row.row, upd);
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
  try {
    var hdr = sh.getRange(1, 1, 1, HEADERS.length).getValues()[0];
    for (var hi = 0; hi < HEADERS.length; hi++) {
      if (String(hdr[hi] || '') !== HEADERS[hi]) sh.getRange(1, hi + 1).setValue(HEADERS[hi]);
    }
  } catch (e) { }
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
    else if (req.action === 'syncPush') out = syncPush_(req);
    else if (req.action === 'syncPull') out = syncPull_(req);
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
  if (op === 'convertLifetime') return adminConvertLifetime(pass, req.key);
  if (op === 'resetMachine') return adminResetMachine(pass, req.key, req.device);
  if (op === 'delete') return adminDelete(pass, req.key);
  if (op === 'getSettings') return adminGetSettings(pass);
  if (op === 'saveSettings') return adminSaveSettings(pass, req.data);
  if (op === 'activity') return adminActivity(pass);
  return { ok: false, error: 'Unknown admin op: ' + op };
}

function apiActivate(req) {
  var key = String(req.key || '').toUpperCase().trim();
  if (!keyFormatValid_(key)) return { ok: false, error: 'Key ka format ghalat hai.' };
  if (!keyChecksumValid_(key)) return { ok: false, error: 'Key ghalat hai — checksum match nahi hui. Key dobara check karein.' };
  var row = findRow_(key);
  if (!row) return { ok: false, error: 'Ye key nahi mili — key dobara check karein ya Akbar se rabta karein.' };
  var v = row.values;
  var status = v[2];
  if (status === 'revoked') return { ok: false, status: 'revoked', error: 'Ye license revoke ho gayi hai.' };
  if (status === 'active') {
    // Dobara activation: bound device par OK; naya device 2nd slot khaali ho to bind ho jata hai.
    if (v[1] !== 'lifetime' && v[8] && Number(v[8]) < Date.now())
      return { ok: false, status: 'expired', type: v[1], expiresAt: Number(v[8]), error: 'License expire ho gayi hai.' };
    var bound = parseDevices_(v[6]);
    var mid = String(req.machineId || '').trim();
    var bind = bindDevice_(bound, mid, reqDeviceType_(req));
    if (!bind.ok) return { ok: false, error: bind.error };
    touchDevice_(row, bind.list, mid);
    return { ok: true, type: v[1], activatedAt: Number(v[7] || 0), expiresAt: v[8] ? Number(v[8]) : null };
  }
  // status 'issued' -> pehli activation
  var now = Date.now();
  var exp = v[1] === 'lifetime' ? null : now + YEAR_MS;
  var firstMid = String(req.machineId || '').trim();
  var firstType = reqDeviceType_(req);
  var seen0 = {};
  if (firstMid) seen0[firstMid] = now;
  updateRow_(row.row, { status: 'active', machineId: firstMid ? serializeDevices_([{ id: firstMid, type: firstType }]) : '', activatedAt: now, expiresAt: exp, lastCheck: now, deviceSeen: JSON.stringify(seen0) });
  logActivity_('activated', v[3] || '', key, '');
  return { ok: true, type: v[1], activatedAt: now, expiresAt: exp };
}

function apiCheck(req) {
  var key = String(req.key || '').toUpperCase().trim();
  if (!keyFormatValid_(key)) return { ok: false, error: 'Key ka format ghalat hai.' };
  if (!keyChecksumValid_(key)) return { ok: false, error: 'Key ghalat hai — checksum match nahi hui. Key dobara check karein.' };
  var row = findRow_(key);
  if (!row) return { ok: false, error: 'Key nahi mili.' };
  var v = row.values;
  if (v[2] === 'revoked') return { ok: false, status: 'revoked', error: 'License revoke ho gayi hai.' };
  if (v[2] === 'issued') return { ok: false, error: 'Key abhi activate nahi hui.' };
  var bound = parseDevices_(v[6]);
  var mid = String(req.machineId || '').trim();
  var upd = { lastCheck: Date.now() };
  var bind = bindDevice_(bound, mid, reqDeviceType_(req));
  if (!bind.ok) return { ok: false, error: bind.error };
  if (bind.added) logActivity_('device-bound', v[3] || '', key, mid);
  upd.machineId = serializeDevices_(bind.list);
  var seenC = parseSeen_(v[11]);
  if (mid) { seenC[mid] = Date.now(); upd.deviceSeen = JSON.stringify(seenC); }
  if (v[1] !== 'lifetime' && v[8] && Number(v[8]) < Date.now())
    return { ok: false, status: 'expired', type: v[1], expiresAt: Number(v[8]), error: 'License expire ho gayi hai.' };
  updateRow_(row.row, upd);
  /* v1.3.1: daysLeft exact (floor) — ceil showed 1 day for an expiry 1h
     away, and a licence expired 1h ago still read as active in the panel. */
  var daysLeft = v[1] === 'lifetime' ? null : Math.floor((Number(v[8]) - Date.now()) / 86400000);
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
  // First-come takeover rokna: licenses pehle se hon to panel se passcode
  // set nahi ho sakta (warna /exec URL janne wala koi bhi admin ban jata).
  // Owner editor ki Project Settings > Script Properties me ADMIN_PASSCODE khud set kare.
  var data = getSheet_().getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (data[i][0]) return { ok: false, error: 'Passcode set nahi ho sakta — licenses pehle se maujood hain. Owner Apps Script editor ki Project Settings > Script Properties mein ADMIN_PASSCODE khud set karein.' };
  }
  props.setProperty('ADMIN_PASSCODE', String(pass));
  return { ok: true };
}
function adminCheckPass_(pass) {
  if (adminLockLeft_() > 0) return false;
  var saved = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSCODE');
  return !!saved && String(pass) === saved;
}
/* M11: brute-force lockout — 5 ghalat login ke baad 15 minute ka lock.
   Counter + lock timestamp Script Properties me (global — Apps Script me
   per-IP pehchan aasani se nahi milti). Lock ke dauran har admin op band
   hai (adminCheckPass_ false deta hai); kamyab login counter reset karta hai. */
var ADMIN_MAX_FAILS = 5;
var ADMIN_LOCK_MS = 15 * 60000;
var ADMIN_FAIL_PROP = 'ADMIN_FAIL_COUNT';
var ADMIN_LOCK_PROP = 'ADMIN_LOCKED_UNTIL';
function adminLockLeft_() {
  var until = Number(PropertiesService.getScriptProperties().getProperty(ADMIN_LOCK_PROP) || 0);
  var left = until - Date.now();
  return left > 0 ? left : 0;
}
function adminLogin(pass) {
  var props = PropertiesService.getScriptProperties();
  var left = adminLockLeft_();
  if (left > 0) return { ok: false, error: 'Bohat zyada ghalat koshishein — ' + Math.ceil(left / 60000) + ' minute baad dobara koshish karein.' };
  if (!props.getProperty('ADMIN_PASSCODE')) return { ok: false, error: 'Passcode abhi set nahi hua.' };
  if (adminCheckPass_(pass)) {
    props.deleteProperty(ADMIN_FAIL_PROP);
    props.deleteProperty(ADMIN_LOCK_PROP);
    return { ok: true };
  }
  var fails = Number(props.getProperty(ADMIN_FAIL_PROP) || 0) + 1;
  props.setProperty(ADMIN_FAIL_PROP, fails);
  if (fails >= ADMIN_MAX_FAILS) {
    props.setProperty(ADMIN_LOCK_PROP, Date.now() + ADMIN_LOCK_MS);
    return { ok: false, error: 'Bohat zyada ghalat koshishein — 15 minute ke liye lock ho gaya hai.' };
  }
  return { ok: false, error: 'Ghalat passcode.' };
}
function adminChangePasscode(oldPass, newPass) {
  if (!adminCheckPass_(oldPass)) return { ok: false, error: 'Purana passcode ghalat hai.' };
  if (!newPass || String(newPass).length < 4) return { ok: false, error: 'Naya passcode kam az kam 4 harf ka ho.' };
  PropertiesService.getScriptProperties().setProperty('ADMIN_PASSCODE', String(newPass));
  return { ok: true };
}
// Passcode bhool jayein to: Apps Script editor me is function ko select kar ke
// Run dabayein — passcode delete ho jayega, panel dobara naya banane ko kahega.
function resetAdminPasscode() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty('ADMIN_PASSCODE');
  props.deleteProperty(ADMIN_FAIL_PROP);
  props.deleteProperty(ADMIN_LOCK_PROP);
}
function adminList(pass) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var data = getSheet_().getDataRange().getValues();
  var clients = [];
  var now = Date.now();
  var regMap = syncRegistryMap_();
  for (var i = 1; i < data.length; i++) {
    var v = data[i];
    if (!v[0]) continue;
    var reg = regMap[String(v[0]).toUpperCase().trim()] || null;
    var status = v[2];
    var daysLeft = null;
    if (status === 'active' && v[1] !== 'lifetime' && v[8]) {
      /* v1.3.1: daysLeft exact (floor) + expiry at the real time — ceil let
         a licence expired <24h ago still show as 'active' in the panel. */
      daysLeft = Math.max(0, Math.floor((Number(v[8]) - now) / 86400000));
      if (Number(v[8]) <= now) status = 'expired';
    }
    clients.push({
      key: v[0], type: v[1], status: status,
      shopName: v[3] || '', owner: v[4] || '', phone: v[5] || '',
      machineBound: !!v[6],
      machineId: v[6] || '',
      deviceCount: parseDevices_(v[6]).length,
      devices: parseDevices_(v[6]).map(function(d) {
        return { id: d.id, type: d.type, lastSeen: Number(parseSeen_(v[11])[d.id] || 0) || null };
      }),
      lastSyncAt: reg ? reg.lastSyncAt : null,
      syncSeq: reg ? reg.syncSeq : 0,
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
    '', '', '', '', String(data.notes || '').trim(), '']);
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
function adminConvertLifetime(pass, key) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var row = findRow_(String(key || '').toUpperCase().trim());
  if (!row) return { ok: false, error: 'Key nahi mili.' };
  if (row.values[2] === 'revoked') return { ok: false, error: 'Revoke hui license convert nahi hoti.' };
  if (row.values[1] === 'lifetime') return { ok: false, error: 'Ye license pehle se lifetime hai.' };
  var now = Date.now();
  updateRow_(row.row, { type: 'lifetime', expiresAt: null, lastCheck: now });
  logActivity_('converted', row.values[3] || '', key, '1-Year se Lifetime');
  return { ok: true, type: 'lifetime', expiresAt: null };
}
function adminResetMachine(pass, key, device) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var row = findRow_(String(key || '').toUpperCase().trim());
  if (!row) return { ok: false, error: 'Key nahi mili.' };
  if (row.values[2] === 'issued') return { ok: false, error: 'Key abhi activate nahi hui.' };
  var dev = String(device || 'all').toLowerCase().trim();
  if (dev !== 'pc' && dev !== 'mobile' && dev !== 'all' && dev !== 'unknown')
    return { ok: false, error: 'Device ghalat hai — pc, mobile ya all bhejein.' };
  var bound = parseDevices_(row.values[6]);
  var seen = parseSeen_(row.values[11]);
  var keep = [];
  var removed = 0;
  bound.forEach(function(d) {
    if (dev === 'all' || d.type === dev) { removed++; delete seen[d.id]; }
    else keep.push(d);
  });
  updateRow_(row.row, { machineId: serializeDevices_(keep), deviceSeen: JSON.stringify(seen) });
  logActivity_(dev === 'mobile' ? 'mobile-reset' : dev === 'pc' ? 'pc-reset' : 'device-reset',
    row.values[3] || '', key, dev === 'all' ? 'dono devices' : dev);
  return { ok: true, removed: removed, remaining: keep.length };
}
function adminDelete(pass, key) {
  if (!adminCheckPass_(pass)) return { ok: false, error: 'Ghalat passcode.' };
  var row = findRow_(String(key || '').toUpperCase().trim());
  if (!row) return { ok: false, error: 'Key nahi mili.' };
  getSheet_().deleteRow(row.row);
  // Registry pointer bhi hatayein taake mustaqbil ki key se takrao na ho;
  // shop ki sync spreadsheet backup ke tor par Drive me rehti hai (delete nahi hoti).
  var reg = findSyncRow_(String(key || '').toUpperCase().trim());
  if (reg) getSyncRegistrySheet_().deleteRow(reg.row);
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

/* ---------------- v1.3.0: central sync (license server = sync server) ----------------
   Har shop ka data us ki apni spreadsheet me (Akbar ki Drive, folder
   "Agri Mall POS Sync"); SyncRegistry tab key ko spreadsheet se jorta hai.
   Server dumb store hai — merge app karti hai; push par syncSeq CAS hota hai. */

var SYNC_REG_TAB = 'SyncRegistry';
var SYNC_REG_HEADERS = ['key', 'spreadsheetId', 'url', 'shopName', 'createdAt', 'lastPushAt', 'lastPullAt', 'syncSeq'];
var SYNC_CHUNK = 40000; // ek cell me itne characters (Google limit 50000 hai)
var SYNC_FOLDER_NAME = 'Agri Mall POS Sync';
var SYNC_MAX_DEVICES = 2; // 1 PC + 1 phone (design doc Q1)
var SYNC_META_HEADERS = ['savedAt', 'updatedAt', 'syncSeq', 'activeDb', 'lastPushId', 'lastPushSeq'];
var SYNC_DB_HEADERS = ['chunk', 'data'];

/* Pretty tabs: shop script ka PRETTY map (jaisa ka taisa) + SaaS collections
   (warehouses, companies, stockTransfers, cheques, journals, users,
   loginHistory). users me password hash/salt kabhi nahi — sirf pehchan. */
var SYNC_PRETTY = {
  products:  [['id','ID'],['name','Name / نام'],['sku','SKU / کوڈ'],['barcode','Barcode / بارکوڈ'],['category','Category / قسم'],['manufacturer','Company / کمپنی'],['unit','Unit / اکائی'],['cost','Cost / قیمت خرید'],['price','Price / قیمت فروخت'],['stock','Stock / اسٹاک'],['alertQty','Alert Qty / کم اسٹاک حد'],['batchNo','Batch No / بیچ نمبر'],['mfg','Mfg Date / تیاری'],['exp','Expiry / میعاد'],['notes','Notes / نوٹ'],['active','Active / فعال']],
  customers: [['id','ID'],['name','Name / نام'],['phone','Phone / فون'],['village','Village / گاؤں'],['accType','Account Type / کھاتہ قسم'],['ledgerType','Ledger Type / لیجر'],['creditLimit','Credit Limit / ادھار حد'],['address','Address / پتہ']],
  suppliers: [['name','Name / نام'],['phone','Phone / فون'],['address','Address / پتہ'],['notes','Notes / نوٹ']],
  sales:     [['id','ID'],['no','Invoice No / انوائس'],['date','Date / تاریخ'],['ts','TS'],['customerId','Customer ID'],['customerName','Customer / گاہک'],['walkin','Walk-in'],['itemsJSON','Items'],['subtotal','Subtotal / ذیلی رقم'],['discount','Discount / رعایت'],['total','Total / کل رقم'],['paid','Paid / وصول شدہ'],['due','Due / بقایا'],['cashPaid','Cash Paid / نقد وصول'],['method','Method / طریقہ'],['by','By / بیچنے والا'],['cashier','Cashier / کیشیئر'],['profit','Profit / منافع']],
  purchases: [['id','ID'],['date','Date / تاریخ'],['supplier','Supplier / سپلائر'],['phone','Phone / فون'],['invoiceRef','Invoice Ref / بل نمبر'],['itemsJSON','Items'],['goodsTotal','Goods Total'],['freight','Freight / کرایہ'],['labour','Labour / مزدوری'],['otherCost','Other / دیگر'],['landed','Landed / کل خرچ'],['total','Total / کل رقم'],['advance','Advance / پیشگی'],['balance','Balance / بقایا'],['status','Status / حالت']],
  payments:  [['id','ID'],['no','Receipt No / رسید'],['date','Date / تاریخ'],['type','Type / قسم'],['amount','Amount / رقم'],['method','Method / طریقہ'],['status','Status / حالت'],['accountName','Account / کھاتہ'],['ref','Ref / حوالہ'],['purpose','Purpose / مقصد'],['notes','Notes / نوٹ'],['by','By']],
  holds:     [['id','ID'],['date','Date / تاریخ'],['customerId','Customer ID'],['customerName','Customer / گاہک'],['walkinPhone','Phone / فون'],['itemsJSON','Items'],['subtotal','Subtotal / ذیلی رقم'],['discount','Discount / رعایت'],['total','Total / کل رقم'],['advance','Advance / پیشگی'],['status','Status / حالت'],['notes','Notes / نوٹ'],['by','By']],
  tempLedger:[['id','ID'],['date','Date / تاریخ'],['name','Name / نام'],['phone','Phone / فون'],['type','Type / قسم'],['amount','Amount / رقم'],['notes','Notes / نوٹ'],['ts','TS']],
  parked:    [['id','ID'],['ts','TS'],['customerName','Customer / گاہک'],['itemsJSON','Items'],['total','Total / کل رقم']],
  logs:      [['ts','TS'],['action','Action / عمل'],['detail','Detail / تفصیل']],
  warehouses: [['id','ID'],['name','Name / نام'],['type','Type / قسم'],['address','Address / پتہ'],['active','Active / فعال'],['ts','TS']],
  companies: [['id','ID'],['name','Name / نام'],['type','Type / قسم'],['category','Category'],['phone','Phone / فون'],['address','Address / پتہ']],
  stockTransfers: [['id','ID'],['date','Date / تاریخ'],['productId','Product ID'],['productName','Product / چیز'],['fromWarehouseId','From / سے'],['toWarehouseId','To / تک'],['qty','Qty / مقدار'],['unit','Unit / اکائی'],['cost','Cost / لاگت'],['note','Note / نوٹ'],['by','By']],
  cheques:   [['id','ID'],['chequeNo','Cheque No / چیک نمبر'],['bank','Bank / بینک'],['partyName','Party / فریق'],['direction','Direction / سمت'],['amount','Amount / رقم'],['issueDate','Issue Date / اجرا'],['dueDate','Due Date / میعاد'],['status','Status / حالت'],['note','Note / نوٹ']],
  journals:  [['id','ID'],['date','Date / تاریخ'],['fromAccountId','From / سے'],['toAccountId','To / تک'],['amount','Amount / رقم'],['note','Note / نوٹ']],
  users:     [['id','ID'],['username','Username'],['name','Name / نام'],['role','Role / کردار'],['active','Active / فعال']],
  loginHistory: [['id','ID'],['username','Username'],['name','Name / نام'],['loginAt','Login / لاگ ان'],['logoutAt','Logout / لاگ آؤٹ']]
};

/* ---------------- auth: key + bound device + active status ---------------- */
function syncAuth_(req) {
  var key = String(req.key || '').toUpperCase().trim();
  if (!keyFormatValid_(key)) return { ok: false, error: 'Key ka format ghalat hai.' };
  if (!keyChecksumValid_(key)) return { ok: false, error: 'Key ghalat hai — checksum match nahi hui.' };
  var row = findRow_(key);
  if (!row) return { ok: false, error: 'Key nahi mili.' };
  var v = row.values;
  if (v[2] === 'revoked') return { ok: false, status: 'revoked', error: 'License revoke ho gayi hai — sync band hai.' };
  if (v[2] === 'issued') return { ok: false, error: 'Key abhi activate nahi hui.' };
  if (v[2] !== 'active') return { ok: false, error: 'License active nahi hai — sync band hai.' };
  if (v[1] !== 'lifetime' && v[8] && Number(v[8]) < Date.now())
    return { ok: false, status: 'expired', error: 'License expire ho gayi hai — sync band hai. Renew ke baad sync dobara chalegi.' };
  var mid = String(req.machineId || '').trim();
  var bound = parseDevices_(v[6]);
  var mine = null;
  bound.forEach(function(d) { if (d.id === mid) mine = d; });
  if (!mid || !mine)
    return { ok: false, error: 'Ye device is license se attach nahi hai — pehle isi key se activate karein.' };
  var dtype = reqDeviceType_(req);
  if (mine.type === 'unknown' && dtype !== 'unknown') mine.type = dtype;
  try { touchDevice_(row, bound, mid); } catch (e) { }
  return { ok: true, key: key, shopName: v[3] || '', row: row };
}

/* ---------------- lock: CAS atomic + pull snapshot consistent ---------------- */
function syncWithLock_(fn) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    return { ok: false, error: 'busy' };
  }
  try { return fn(); }
  finally { lock.releaseLock(); }
}

/* ---------------- registry: key -> shop spreadsheet ---------------- */
function getSyncRegistrySheet_() {
  var ss = getSpreadsheet_();
  var sh = ss.getSheetByName(SYNC_REG_TAB);
  if (!sh) {
    sh = ss.insertSheet(SYNC_REG_TAB);
    sh.appendRow(SYNC_REG_HEADERS);
    sh.setFrozenRows(1);
  }
  return sh;
}
function findSyncRow_(key) {
  var data = getSyncRegistrySheet_().getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0] || '').toUpperCase().trim() === key) return { row: i + 1, values: data[i] };
  }
  return null;
}
/* adminList ka join: har key ke liye aakhri sync + seq. */
function syncRegistryMap_() {
  var data = getSyncRegistrySheet_().getDataRange().getValues();
  var m = {};
  for (var i = 1; i < data.length; i++) {
    var v = data[i];
    if (!v[0]) continue;
    var last = Math.max(Number(v[5] || 0), Number(v[6] || 0));
    m[String(v[0]).toUpperCase().trim()] = { lastSyncAt: last || null, syncSeq: Number(v[7] || 0) };
  }
  return m;
}
function syncTouchRegistry_(key, field, value) {
  var reg = findSyncRow_(key);
  if (!reg) return;
  var col = 0;
  if (field === 'lastPushAt') col = 6;
  if (field === 'lastPullAt') col = 7;
  if (field === 'syncSeq') col = 8;
  if (col) getSyncRegistrySheet_().getRange(reg.row, col).setValue(value);
}

/* ---------------- per-shop spreadsheet: find-or-create / open ---------------- */
function getSyncFolder_() {
  var folders = DriveApp.getFoldersByName(SYNC_FOLDER_NAME);
  if (folders.hasNext()) return folders.next();
  return DriveApp.createFolder(SYNC_FOLDER_NAME);
}
function getShopSpreadsheet_(key, shopName) {
  var reg = findSyncRow_(key);
  if (reg && reg.values[1]) {
    // Registry me id maujood hai: ya to wohi spreadsheet kholna hai, ya
    // loud fail karna hai. Nayi spreadsheet bana kar registry overwrite
    // karna MANA hai — warna asli data orphan ho jata hai (M10).
    var existing = null;
    try { existing = SpreadsheetApp.openById(String(reg.values[1])); } catch (e) { existing = null; }
    if (existing) return existing;
    throw new Error('Shop spreadsheet nahi khul rahi — data mehfooz rakhne ke liye sync rok di gayi hai. Akbar se rabta karein.');
  }
  var name = 'Agri Mall POS Sync - ' + (shopName || key) + ' (' + key + ')';
  var ss = SpreadsheetApp.create(name);
  try {
    var folder = getSyncFolder_();
    var file = DriveApp.getFileById(ss.getId());
    folder.addFile(file);
    DriveApp.getRootFolder().removeFile(file);
  } catch (e) { }
  var now = Date.now();
  var sh = getSyncRegistrySheet_();
  if (reg) {
    sh.getRange(reg.row, 2).setValue(ss.getId());
    sh.getRange(reg.row, 3).setValue(ss.getUrl());
    sh.getRange(reg.row, 4).setValue(shopName || '');
  } else {
    sh.appendRow([key, ss.getId(), ss.getUrl(), shopName || '', now, '', '', 0]);
  }
  return ss;
}
function openShopSpreadsheet_(key) {
  var reg = findSyncRow_(key);
  if (!reg || !reg.values[1]) return null;
  try { return SpreadsheetApp.openById(String(reg.values[1])); }
  catch (e) { return null; }
}

/* ---------------- sheet helpers (shop script jaisa shape) ---------------- */
function getShopSheet_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  return sh;
}
function clearSyncValues_(sh, ncols) {
  var maxR = sh.getMaxRows();
  if (maxR > 1) sh.getRange(2, 1, maxR - 1, ncols).clearContent();
}
function styleSyncHeader_(sh, ncols) {
  sh.getRange(1, 1, 1, ncols).setFontWeight('bold').setBackground('#0e5c3f').setFontColor('#ffffff');
  sh.setFrozenRows(1);
}

/* ---------------- _meta: savedAt + syncSeq + active slot + last pushId ----------------
   M-S8 (8 Dec 2026): _db ab do slot me hai — '_db' (slot A, purani copy ke
   liye bhi wahi naam) aur '_dbB' (slot B). Push naya data hamesha GHAR-FAAL
   (staging) slot me likhta hai, parh kar tasdeeq karta hai, aur sirf phir
   _meta ki EK write se active slot + seq badalta hai. _meta ki write fail
   ho to purana slot + purana seq bilkul mehfooz rehte hain — push ke
   aadhe me fail hone par bhi purana data parhne ke qabil rehta hai.
   M-S11: _meta me aakhri push ka pushId + us ka seq bhi rehta hai, taake
   dobara bheja gaya push pehchana ja sake. Purani _meta (sirf 3 column)
   bhi chalti hai — khaali column ka matlab slot A aur koi pushId nahi. */
function readShopMeta_(ss) {
  var meta = ss.getSheetByName('_meta');
  if (!meta || meta.getLastRow() < 2) return { savedAt: 0, seq: 0, slot: 'A', lastPushId: '', lastPushSeq: 0 };
  var v = meta.getRange(2, 1, 1, 6).getValues()[0];
  var slot = String(v[3] || 'A').toUpperCase().trim();
  if (slot !== 'A' && slot !== 'B') slot = 'A';
  return { savedAt: Number(v[0] || 0), seq: Number(v[2] || 0), slot: slot, lastPushId: String(v[4] || ''), lastPushSeq: Number(v[5] || 0) };
}
function writeShopMeta_(ss, savedAt, seq, slot, pushId) {
  var meta = getShopSheet_(ss, '_meta');
  // Header + data EK hi setValues call me — yehi commit point hai.
  meta.getRange(1, 1, 2, 6).setValues([SYNC_META_HEADERS, [savedAt, new Date(), seq, slot, pushId || '', seq]]);
}

/* ---------------- _db: poora DB, chunked JSON, dual slot ---------------- */
function dbSheetName_(slot) {
  return slot === 'B' ? '_dbB' : '_db';
}
function readShopDbSlot_(ss, slot) {
  var dbSh = ss.getSheetByName(dbSheetName_(slot));
  if (!dbSh || dbSh.getLastRow() < 2) return null;
  var vals = dbSh.getRange(2, 1, dbSh.getLastRow() - 1, 2).getValues();
  var chunks = [];
  for (var i = 0; i < vals.length; i++) {
    if (vals[i][1] !== '' && vals[i][1] !== null && vals[i][1] !== undefined)
      chunks.push({ n: Number(vals[i][0] || 0), data: vals[i][1] });
  }
  if (!chunks.length) return null;
  chunks.sort(function(a, b) { return a.n - b.n; });
  try { return JSON.parse(chunks.map(function(c) { return c.data; }).join('')); }
  catch (e) { return { corrupt: true }; }
}
function readShopDb_(ss) {
  var meta = readShopMeta_(ss);
  return readShopDbSlot_(ss, meta.slot);
}
function writeShopDbSlot_(ss, slot, db) {
  var blob = JSON.stringify(db);
  var parts = [];
  for (var i = 0; i < blob.length; i += SYNC_CHUNK) parts.push(blob.substring(i, i + SYNC_CHUNK));
  var dbSh = getShopSheet_(ss, dbSheetName_(slot));
  clearSyncValues_(dbSh, 2);
  dbSh.getRange(1, 1, 1, 2).setValues([SYNC_DB_HEADERS]);
  if (parts.length) {
    var rows = parts.map(function(p, idx) { return [idx + 1, p]; });
    // M8: pehle plain-text format — warna '=' '+' '-' '@' se shuru hone
    // wala chunk Sheets me formula ban jata hai aur server copy kharab ho jati hai.
    var rng = dbSh.getRange(2, 1, rows.length, 2);
    rng.setNumberFormat('@');
    rng.setValues(rows);
  }
}
/* Staging slot me likhi copy ko parh kar tasdeeq karein — parse ho aur
   savedAt wahi ho jo likha tha. Ghalat nikle to commit nahi hota. */
function verifyShopDbSlot_(ss, slot, db) {
  try {
    var back = readShopDbSlot_(ss, slot);
    if (!back || back.corrupt) return false;
    if (Number(back.savedAt || 0) !== Number(db.savedAt || 0)) return false;
    return true;
  } catch (e) { return false; }
}

/* ---------------- pretty tabs + settings + top items + light dashboard ---------------- */
function syncCalcProfit_(s) {
  var p = 0;
  (s.items || []).forEach(function(it) {
    p += Number(it.qty || 0) * (Number(it.rate || 0) - Number(it.cost || 0));
  });
  return Math.round(p - Number(s.discount || 0));
}
function flatSyncRow_(obj, cols) {
  return cols.map(function(c) {
    var k = c[0];
    var v = obj[k];
    if (k === 'itemsJSON') v = JSON.stringify(obj.items || []);
    if (k === 'profit') v = syncCalcProfit_(obj);
    if (v === undefined || v === null) return '';
    if (typeof v === 'object') return JSON.stringify(v);
    return v;
  });
}
function writeShopPrettyTabs_(ss, db) {
  Object.keys(SYNC_PRETTY).forEach(function(tab) {
    var cols = SYNC_PRETTY[tab];
    var rows = db[tab] || [];
    if (tab === 'logs') rows = rows.slice(-300);
    if (tab === 'loginHistory') rows = rows.slice(-200);
    var sh = getShopSheet_(ss, tab);
    clearSyncValues_(sh, cols.length);
    sh.getRange(1, 1, 1, cols.length).setValues([cols.map(function(c) { return c[1]; })]);
    styleSyncHeader_(sh, cols.length);
    if (rows.length) {
      var data = rows.map(function(r) { return flatSyncRow_(r, cols); });
      sh.getRange(2, 1, data.length, cols.length).setValues(data);
    }
  });
  var s = db.settings || {};
  var sSh = getShopSheet_(ss, 'settings');
  clearSyncValues_(sSh, 2);
  sSh.getRange(1, 1, 1, 2).setValues([['Key', 'Value']]);
  styleSyncHeader_(sSh, 2);
  var keys = Object.keys(s);
  if (keys.length) {
    var srows = keys.map(function(k) {
      var v = s[k];
      return [k, (typeof v === 'object') ? JSON.stringify(v) : v];
    });
    sSh.getRange(2, 1, srows.length, 2).setValues(srows);
  }
}
function writeShopTopItems_(ss, db) {
  var m = {};
  (db.sales || []).forEach(function(s) {
    (s.items || []).forEach(function(it) {
      var k = it.pid || it.name;
      if (!m[k]) m[k] = { name: it.name || '', unit: it.unit || '', qty: 0, amt: 0, prof: 0 };
      m[k].qty += Number(it.qty || 0);
      m[k].amt += Number(it.amount || 0);
      m[k].prof += Number(it.qty || 0) * (Number(it.rate || 0) - Number(it.cost || 0));
    });
  });
  var arr = Object.keys(m).map(function(k) { return m[k]; });
  arr.sort(function(a, b) { return b.qty - a.qty; });
  arr = arr.slice(0, 10);
  var sh = getShopSheet_(ss, 'Top Items');
  var cols = ['Product / چیز', 'Unit / اکائی', 'Qty Sold / فروخت مقدار', 'Amount / رقم', 'Profit / منافع'];
  clearSyncValues_(sh, cols.length);
  sh.getRange(1, 1, 1, cols.length).setValues([cols]);
  styleSyncHeader_(sh, cols.length);
  if (arr.length) {
    var data = arr.map(function(r) { return [r.name, r.unit, r.qty, Math.round(r.amt), Math.round(r.prof)]; });
    sh.getRange(2, 1, data.length, cols.length).setValues(data);
  }
}
function syncCustBal_(c, db) {
  var b = Number(c.opening) || 0;
  if (c.openingDir === 'advance') b = -b;
  (db.sales || []).forEach(function(s) { if (s.customerId === c.id) b += Number(s.total || 0) - Number(s.paid || 0); });
  (db.payments || []).forEach(function(p) { if (p.accountId === c.id) b += p.type === 'out' ? Number(p.amount || 0) : -Number(p.amount || 0); });
  return Math.round(b);
}
function writeShopLightDashboard_(ss, db) {
  var sh = getShopSheet_(ss, 'Dashboard');
  sh.clear();
  var today = new Date().toISOString().slice(0, 10);
  var sales = db.sales || [];
  var cashToday = 0, ledToday = 0;
  sales.forEach(function(s) {
    if (s.date !== today) return;
    if (s.method === 'credit') ledToday += Number(s.total || 0);
    else cashToday += Number(s.total || 0);
  });
  var udhaar = 0;
  (db.customers || []).forEach(function(c) {
    var b = syncCustBal_(c, db);
    if (b > 0) udhaar += b;
  });
  var stockCost = (db.products || []).reduce(function(a, p) { return a + Number(p.stock || 0) * Number(p.cost || 0); }, 0);
  var rows = [
    ['Agri Mall POS — Sync Dashboard', ''],
    ['Last sync', new Date().toLocaleString()],
    ['Shop', (db.settings && db.settings.shopName) || ''],
    ['', ''],
    ['Aaj ki cash sale', Math.round(cashToday)],
    ['Aaj ki udhaar sale', Math.round(ledToday)],
    ['Kul udhaar (baqi)', Math.round(udhaar)],
    ['Stock value (cost)', Math.round(stockCost)],
    ['Products', (db.products || []).length],
    ['Customers', (db.customers || []).length],
    ['Sales (kul)', sales.length],
    ['Payments (kul)', (db.payments || []).length]
  ];
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
  sh.getRange(1, 1, 1, 2).setFontWeight('bold').setBackground('#0e5c3f').setFontColor('#ffffff');
  sh.setColumnWidth(1, 220);
  sh.setColumnWidth(2, 220);
}

/* ---------------- syncPush: CAS + dumb-store write ----------------
   M-S12: lock ke andar auth DOBARA check hoti hai — lock ka wait karte
   hue revoke/expiry ho jaye to purani auth par write nahi hoti.
   M-S11: pushId (optional) — dobara bheja gaya push dobara likhe baghair
   maujooda seq ke saath kamyab wapas hota hai. pushId ke baghair push
   pehle jaisa hi chalta hai.
   M-S8: naya data pehle staging slot me likha + tasdeeq kiya jata hai;
   _meta/seq sirf aakhir me badalta hai, is liye aadha fail hone wala
   push purana data kharab nahi karta. */
/* v1.3.3 tombstone union: kisi device ki ghari jump kar jaye to us ka
   client prune saare delete-nishan saaf karke khaali deleted[] push kar
   sakta hai — server par pehle se mehfooz nishan kabhi is se na mitein.
   Stored + incoming ka union (har id par max ts), phir SERVER ki ghari
   (Apps Script Date.now hamesha theek) se 90 din se purane expire. */
function unionTombstones_(stored, incoming) {
  var map = {};
  [stored, incoming].forEach(function(list) {
    (Array.isArray(list) ? list : []).forEach(function(d) {
      if (d && d.id) map[d.id] = Math.max(map[d.id] || 0, Number(d.ts || 0));
    });
  });
  var cut = Date.now() - 90 * 86400000;
  return Object.keys(map).filter(function(id) { return map[id] > cut; })
    .map(function(id) { return { id: id, ts: map[id] }; });
}
function syncPush_(req) {
  var auth = syncAuth_(req);
  if (!auth.ok) return auth;
  return syncWithLock_(function() {
    var auth2 = syncAuth_(req);
    if (!auth2.ok) return auth2;
    auth = auth2;
    var ss = openShopSpreadsheet_(auth.key);
    var meta = ss ? readShopMeta_(ss) : { savedAt: 0, seq: 0, slot: 'A', lastPushId: '', lastPushSeq: 0 };
    var pushId = String(req.pushId || '').trim();
    if (pushId && meta.lastPushId === pushId)
      return { ok: true, savedAt: meta.savedAt, seq: meta.seq, duplicate: true };
    var baseSeq = (req.baseSeq === null || req.baseSeq === undefined) ? null : Number(req.baseSeq);
    if ((baseSeq === null && meta.seq > 0) || (baseSeq !== null && baseSeq !== meta.seq))
      return { ok: false, error: 'stale', savedAt: meta.savedAt, seq: meta.seq };
    var db = req.db || {};
    if (!db || typeof db !== 'object' || !db.settings)
      return { ok: false, error: 'Data ghalat hai — app se dobara sync karein.' };
    // Adhoora/kharab DB server ki achhi copy par overwrite na kare.
    var needCols = ['products', 'customers', 'sales', 'purchases', 'payments'];
    for (var ci = 0; ci < needCols.length; ci++) {
      if (!Array.isArray(db[needCols[ci]]))
        return { ok: false, error: 'Data adhoora hai (collection ghaib: ' + needCols[ci] + ') — app se dobara sync karein, server ka data nahi badla.' };
    }
    if (!ss) ss = getShopSpreadsheet_(auth.key, auth.shopName);
    var savedAt = Math.max(Number(req.savedAt || 0), Number(meta.savedAt || 0), Number(db.savedAt || 0));
    db.savedAt = savedAt;
    var seq = meta.seq + 1;
    // Staging slot: faal slot theek ho to doosra slot, warna kharab/khaali
    // faal slot hi (taake achhi fallback copy kabhi overwrite na ho).
    var activeDb = readShopDbSlot_(ss, meta.slot);
    var target = (activeDb && !activeDb.corrupt) ? (meta.slot === 'A' ? 'B' : 'A') : meta.slot;
    // Tombstone union: stored copy ke delete-nishan incoming khaali list se
    // kabhi na mitein (clock-jump prune protection). Corrupt/missing stored
    // copy par union skip — incoming jaisa hai waisa (expiry phir bhi lagegi).
    db.deleted = unionTombstones_((activeDb && !activeDb.corrupt) ? activeDb.deleted : [], db.deleted);
    try {
      writeShopDbSlot_(ss, target, db);
    } catch (e) {
      return { ok: false, error: 'Server par data likhte hue kharabi — server ka purana data mehfooz hai, dobara sync karein.' };
    }
    if (!verifyShopDbSlot_(ss, target, db))
      return { ok: false, error: 'Server par likhi copy ki tasdeeq nahi hui — server ka purana data mehfooz hai, dobara sync karein.' };
    writeShopMeta_(ss, savedAt, seq, target, pushId);
    // M9: cosmetic writes (pretty tabs / top items / dashboard) ka fail
    // hona push ko fail NA kare — _db + _meta + seq pehle hi update ho
    // chuke hote hain, is liye inhe alag try/catch me chalayein.
    try { writeShopPrettyTabs_(ss, db); } catch (e) { }
    try { writeShopTopItems_(ss, db); } catch (e) { }
    try { writeShopLightDashboard_(ss, db); } catch (e) { }
    syncTouchRegistry_(auth.key, 'lastPushAt', Date.now());
    syncTouchRegistry_(auth.key, 'syncSeq', seq);
    return { ok: true, savedAt: savedAt, seq: seq };
  });
}

/* ---------------- syncPull: read snapshot (kabhi create nahi karta) ----------------
   M-S8: faal slot kharab parse ho to pichli mehfooz copy (doosra slot)
   warning ke saath wapas hoti hai, khaali error nahi. Dono slot kharab
   hon to hi error — us waqt mehfooz copy maujood hi nahi hoti. */
function syncPull_(req) {
  var auth = syncAuth_(req);
  if (!auth.ok) return auth;
  return syncWithLock_(function() {
    var ss = openShopSpreadsheet_(auth.key);
    if (!ss) return { ok: true, savedAt: 0, seq: 0, db: null };
    var meta = readShopMeta_(ss);
    var db = readShopDbSlot_(ss, meta.slot);
    var otherSlot = meta.slot === 'A' ? 'B' : 'A';
    if ((db && db.corrupt) || (db === null && meta.seq > 0)) {
      var fb = readShopDbSlot_(ss, otherSlot);
      if (fb && !fb.corrupt) {
        syncTouchRegistry_(auth.key, 'lastPullAt', Date.now());
        return { ok: true, savedAt: meta.savedAt, seq: meta.seq, db: fb, fallback: true, warning: 'Server ki taaza copy kharab hai — pichli mehfooz copy di ja rahi hai. Akbar se rabta karein.' };
      }
      if (db && db.corrupt) return { ok: false, error: 'Server ka data kharab hai — Akbar se rabta karein.' };
    }
    syncTouchRegistry_(auth.key, 'lastPullAt', Date.now());
    return { ok: true, savedAt: meta.savedAt, seq: meta.seq, db: db };
  });
}

/* ---------------- web app entry: ping (health check) ya admin panel ---------------- */
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || '';
  if (action === 'ping') {
    return jsonOut_({ ok: true, service: 'agri-mall-pos-license', time: Date.now() });
  }
  var page = PANEL_HTML;
  try {
    var liveUrl = ScriptApp.getService().getUrl();
    if (liveUrl) page = PANEL_HTML.split(API_URL_DEFAULT).join(liveUrl);
  } catch (err) { }
  return HtmlService.createHtmlOutput(page)
    .setTitle('Agri Mall POS — License Admin');
}

var PANEL_HTML = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agri Mall POS — License Admin</title>
<style>
  *{box-sizing:border-box} body{margin:0;font-family:Arial,sans-serif;background:#F0F4F0;color:#10231A}
  .wrap{max-width:1020px;margin:0 auto;padding:16px}
  h1{font-size:20px;color:#0E5C3F} h2{font-size:17px;color:#0E5C3F;margin:18px 0 8px}
  .card{background:#fff;border-radius:14px;padding:18px;margin-bottom:16px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
  label{display:block;font-size:13px;color:#64748B;margin:8px 0 4px}
  input,select{width:100%;padding:10px;border:1px solid #CBD5CB;border-radius:8px;font-size:15px}
  input:focus,select:focus{outline:2px solid #86EFAC;border-color:#15803D}
  .btn{display:inline-block;padding:10px 16px;border:0;border-radius:8px;font-size:15px;font-weight:700;cursor:pointer;text-decoration:none;text-align:center}
  .btn:hover{opacity:.92}
  .btn-green{background:#15803D;color:#fff} .btn-blue{background:#2563EB;color:#fff}
  .btn-amber{background:#D97706;color:#fff} .btn-red{background:#DC2626;color:#fff}
  .btn-ghost{background:#E2E8E2;color:#10231A}
  .btn-sm{padding:6px 10px;font-size:13px;margin:2px}
  .tblwrap{overflow-x:auto}
  table{width:100%;border-collapse:collapse;font-size:14px}
  th,td{padding:8px;border-bottom:1px solid #E2E8E2;text-align:left;white-space:nowrap}
  th{color:#64748B;font-size:12px;background:#F8FAF8}
  #rows tr{cursor:pointer} #rows tr:hover td{background:#F8FAF8}
  .badge{display:inline-block;padding:3px 8px;border-radius:20px;font-size:12px;font-weight:700}
  .b-active{background:#DCFCE7;color:#166534} .b-issued{background:#E2E8E2;color:#475569}
  .b-expired{background:#FEE2E2;color:#991B1B} .b-revoked{background:#450A0A;color:#FECACA}
  .hidden{display:none!important}
  .keybox{background:#F0FDF4;border:1px solid #86EFAC;border-radius:10px;padding:12px;font-size:17px;font-weight:700;word-break:break-all}
  .small{font-size:13px;color:#64748B}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}
  .kpi-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
  .kpi{background:#fff;border:1px solid #E2E8E2;border-top:4px solid #15803D;border-radius:12px;padding:14px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
  .kpi .ic{font-size:19px;line-height:1}
  .kpi .num{font-size:29px;font-weight:800;line-height:1.15;margin-top:6px}
  .kpi .lbl{font-size:12.5px;color:#64748B;margin-top:4px}
  .kpi.red{border-top-color:#DC2626} .kpi.red .num{color:#991B1B}
  .kpi.amber{border-top-color:#D97706} .kpi.amber .num{color:#92400E}
  .kpi.gold{border-top-color:#D97706}
  .kpi.grey{border-top-color:#94A3B8}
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
  .topbar{display:flex;align-items:center;gap:14px;background:linear-gradient(135deg,#0B3D2E,#0E5C3F);border-radius:14px;padding:14px 18px;margin-bottom:16px;box-shadow:0 2px 8px rgba(11,61,46,.25)}
  .brand{display:flex;align-items:center;gap:12px}
  .brand img{width:44px;height:44px;border-radius:10px;background:#fff;object-fit:contain}
  .brand-name{color:#fff;font-size:19px;font-weight:800;line-height:1.1}
  .brand-sub{color:#F0CD6E;font-size:12.5px;font-weight:700;letter-spacing:.4px}
  .topnav{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:16px}
  .topnav a{display:inline-block;padding:8px 14px;border-radius:20px;background:#fff;border:1px solid #D9EAD9;color:#0E5C3F;font-size:14px;font-weight:700;text-decoration:none}
  .topnav a:hover{background:#0E5C3F;color:#fff}
  .modal{position:fixed;inset:0;background:rgba(16,35,26,.5);display:flex;align-items:flex-start;justify-content:center;padding:24px 16px;z-index:50;overflow-y:auto}
  .modal .box{background:#fff;border-radius:14px;max-width:600px;width:100%;padding:18px;box-shadow:0 12px 40px rgba(0,0,0,.25)}
  .kv{display:grid;grid-template-columns:130px 1fr;gap:7px 12px;font-size:14px}
  .kv .k{color:#64748B}
  .kv .v{font-weight:600;word-break:break-all}
  @media(max-width:600px){.grid{grid-template-columns:1fr}.kpi-grid{grid-template-columns:1fr 1fr}.kv{grid-template-columns:1fr}.topbar{padding:12px}}
</style></head>
<body><div class="wrap">
<header class="topbar">
  <div class="brand"><img src="data:image/png;base64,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" alt="Agri Mall POS"><div><div class="brand-name">Agri Mall POS</div><div class="brand-sub">LICENSE ADMIN</div></div></div>
</header>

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
  <nav class="topnav">
    <a href="#sec-dashboard">Dashboard</a>
    <a href="#sec-clients">Clients</a>
    <a href="#activity-card">Activity</a>
    <a href="#sec-settings">Settings</a>
  </nav>
  <div class="card" id="sec-dashboard">
    <h2 style="margin-top:0">📊 Dashboard</h2>
    <div class="kpi-grid" id="kpi-row"></div>
    <p class="small" id="rev-hint"></p>
  </div>

  <div class="card" id="alerts-card">
    <h2 style="margin-top:0">⚠️ Alerts</h2>
    <div id="alerts-list"></div>
  </div>

  <div class="card">
    <div class="grid">
      <div>
        <h2 style="margin-top:0">📈 Activations — Aakhri 6 Maah</h2>
        <div id="chart-month"></div>
      </div>
      <div>
        <h2 style="margin-top:0">💰 Revenue — Aakhri 6 Maah</h2>
        <div id="chart-revenue"></div>
        <p class="small" id="rev-chart-hint"></p>
      </div>
    </div>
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
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
      <h2 style="margin-top:0">📋 Activity</h2>
      <button class="btn btn-ghost btn-sm" onclick="downloadActivityCSV()">CSV download karein</button>
    </div>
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

  <div class="card" id="sec-settings">
    <h2>Settings — Prices</h2>
    <p class="small">Apni license prices yahan likhein — ye sirf dashboard ke revenue hisaab ke liye hain. Khaali chhor dein to revenue nahi dikhega.</p>
    <div class="grid">
      <div><label>1-Year price (Rs)</label><input id="s-year" type="number" min="0" placeholder="Rs mein likhein"></div>
      <div><label>Lifetime price (Rs)</label><input id="s-life" type="number" min="0" placeholder="Rs mein likhein"></div>
    </div>
    <button class="btn btn-green" style="margin-top:12px" onclick="saveSettings()">Prices Save Karein</button>
    <p class="small" id="settings-msg"></p>
    <h2 style="margin-top:20px">Passcode badlein</h2>
    <div class="grid">
      <div><label>Maujooda passcode</label><input id="cp-old" type="password"></div>
      <div><label>Naya passcode (kam az kam 4 harf)</label><input id="cp-new" type="password"></div>
    </div>
    <button class="btn btn-ghost" style="margin-top:12px" onclick="changePassForm()">Passcode badlein</button>
    <p class="small" id="cp-msg"></p>
  </div>

  <div class="card" id="sec-clients">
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
      <tr><th>Shop</th><th>Owner / Phone</th><th>Key</th><th>Type</th><th>Status</th><th>Expiry</th><th>Din baaki</th><th>PC</th><th>Last Sync</th><th>Action</th></tr>
      <tbody id="rows"></tbody>
    </table></div>
    <p class="small" id="list-msg"></p>
  </div>
</div>
<div id="detail-modal" class="modal hidden">
  <div class="box">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <h2 style="margin:0" id="detail-title">Client Detail</h2>
      <button class="btn btn-ghost btn-sm" onclick="closeDetail()">Band karein</button>
    </div>
    <div id="detail-body" style="margin-top:12px"></div>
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
    errFn({ message: 'Server se jawab nahi aaya (60 second timeout) — internet check kar ke dobara koshish karein.' });
  }, 60000);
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
    if(!r.ok){ el('login-msg').textContent = r.error || 'Ghalat passcode.'; return; }
    PASS = p;
    el('login-view').classList.add('hidden');
    el('main-view').classList.remove('hidden');
    load();
  });
}
function load(){
  closeDetail();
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
function kpiCard(num, label, cls, icon){
  return '<div class="kpi ' + (cls || '') + '"><div class="ic">' + (icon || '') + '</div><div class="num">' + num + '</div><div class="lbl">' + label + '</div></div>';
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
function revenueBuckets(){
  if (SETTINGS.priceYear == null || SETTINGS.priceLifetime == null) return null;
  var months = monthBuckets();
  months.forEach(function(m){ m.rev = 0; });
  CLIENTS.forEach(function(c){
    if ((c.status !== 'active' && c.status !== 'expired') || !c.activatedAt) return;
    var d = new Date(c.activatedAt);
    var price = c.type === 'lifetime' ? SETTINGS.priceLifetime : SETTINGS.priceYear;
    for (var j = 0; j < months.length; j++) {
      if (months[j].y === d.getFullYear() && months[j].m === d.getMonth()) { months[j].rev += price; break; }
    }
  });
  return months;
}
function svgRevBars(months){
  var max = 0;
  months.forEach(function(m){ if (m.rev > max) max = m.rev; });
  if (max === 0) max = 1;
  var W = 600, H = 190, base = 160, bw = 60, gap = 40;
  var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" style="max-width:640px" role="img">';
  s += '<line x1="0" y1="' + base + '" x2="' + W + '" y2="' + base + '" stroke="#CBD5CB" stroke-width="1"/>';
  months.forEach(function(m, i){
    var h = Math.round((m.rev / max) * 120);
    var x = 20 + i * (bw + gap);
    var y = base - h;
    s += '<rect x="' + x + '" y="' + y + '" width="' + bw + '" height="' + h + '" rx="6" fill="#D97706"/>';
    s += '<text x="' + (x + bw / 2) + '" y="' + (y - 6) + '" text-anchor="middle" font-size="13" font-weight="700" fill="#10231A">' + (m.rev ? fmtRs(m.rev) : '') + '</text>';
    s += '<text x="' + (x + bw / 2) + '" y="' + (base + 20) + '" text-anchor="middle" font-size="13" fill="#64748B">' + m.label + '</text>';
  });
  s += '</svg>';
  return s;
}
function renderRevenue(){
  var months = revenueBuckets();
  if (!months) {
    el('chart-revenue').innerHTML = '<p style="font-size:26px;font-weight:800;color:#10231A;margin:8px 0">—</p>';
    el('rev-chart-hint').textContent = 'Revenue dekhne ke liye neeche Settings mein 1-Year aur Lifetime price set karein.';
    return;
  }
  el('rev-chart-hint').textContent = '';
  el('chart-revenue').innerHTML = svgRevBars(months);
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
    kpiCard(s.total, 'Total Clients', '', '👥') +
    kpiCard(s.active, 'Active', '', '✓') +
    kpiCard(s.issued, 'Issued (activate nahi hui)', 'grey', '📩') +
    kpiCard(s.exp7, '7 din mein expire', 'red', '⚠️') +
    kpiCard(s.exp30, '30 din mein expire', 'amber', '📅') +
    kpiCard(s.expired, 'Expired', 'red', '✕') +
    kpiCard(s.revoked, 'Revoked', 'grey', '🚫') +
    kpiCard(s.lifetime, 'Lifetime', 'gold', '♾') +
    kpiCard(revenueText(s), 'Projected Revenue (Active)', 'gold', '💰');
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
  renderRevenue();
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
  var verbs = { issued: 'key issued', activated: 'license activate hui', revoked: 'license revoke hui', extended: 'license extend hui', converted: 'license lifetime mein convert hui', 'pc-reset': 'PC reset hua', 'mobile-reset': 'Mobile reset hua', 'device-reset': 'Dono devices reset hue', deleted: 'client delete hua', 'device-bound': 'naya device attach hua' };
  return verbs[a.action] || a.action;
}
function fmtDateTime(ms){
  if(!ms) return '—';
  var d = new Date(Number(ms));
  var hh = d.getHours();
  var mm = d.getMinutes();
  return d.getDate() + '/' + (d.getMonth()+1) + '/' + d.getFullYear() + ' ' + (hh < 10 ? '0' + hh : hh) + ':' + (mm < 10 ? '0' + mm : mm);
}
function fmtSyncTime(ms){
  if(!ms) return '—';
  var d = new Date(Number(ms));
  var hh = d.getHours();
  var mm = d.getMinutes();
  return d.getDate() + '/' + (d.getMonth()+1) + ' ' + (hh < 10 ? '0' + hh : hh) + ':' + (mm < 10 ? '0' + mm : mm);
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
  var lines = ['Shop,Owner,Phone,Key,Type,Status,Activated,Expiry,Days Left,Last Sync'];
  list.forEach(function(c){
    lines.push([
      csvCell(c.shopName), csvCell(c.owner), csvCell(c.phone), csvCell(c.key),
      csvCell(c.type === 'lifetime' ? 'Lifetime' : '1-Year'),
      csvCell(c.status),
      csvCell(c.activatedAt ? fmtDate(c.activatedAt) : ''),
      csvCell(c.expiresAt ? fmtDate(c.expiresAt) : ''),
      csvCell(c.daysLeft == null ? '' : c.daysLeft),
      csvCell(c.lastSyncAt ? fmtSyncTime(c.lastSyncAt) : '')
    ].join(','));
  });
  return lines.join(nl);
}
function downloadCSV(){
  var csv = buildCSV(filteredClients());
  var blob = new Blob([String.fromCharCode(0xFEFF) + csv], { type: 'text/csv;charset=utf-8' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'agri-mall-pos-clients.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
}
function buildActivityCSV(){
  var nl = String.fromCharCode(10);
  var lines = ['Time,Action,Shop,Key,Detail'];
  ACTIVITY.forEach(function(a){
    lines.push([csvCell(fmtDateTime(a.time)), csvCell(actText(a)), csvCell(a.shopName), csvCell(a.key), csvCell(a.detail)].join(','));
  });
  return lines.join(nl);
}
function downloadActivityCSV(){
  var csv = buildActivityCSV();
  var blob = new Blob([String.fromCharCode(0xFEFF) + csv], { type: 'text/csv;charset=utf-8' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'agri-mall-pos-activity.csv';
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
    rows += '<tr data-act="showDetail" data-key="' + c.key + '"><td><b>' + esc(c.shopName) + '</b></td><td>' + esc(c.owner) + '<br><span class="small">' + esc(c.phone) + '</span></td>' +
      '<td style="font-family:monospace;font-size:12px">' + esc(c.key) + '</td>' +
      '<td>' + (c.type === 'lifetime' ? 'Lifetime' : '1-Year') + '</td>' +
      '<td><span class="badge ' + badge + '">' + label + '</span></td>' +
      '<td>' + fmtDate(c.expiresAt) + '</td>' +
      '<td>' + (c.daysLeft == null ? '—' : c.daysLeft) + '</td>' +
      '<td>' + (c.deviceCount != null ? c.deviceCount + '/2' : (c.machineBound ? '✓' : '—')) + '</td>' +
      '<td>' + fmtSyncTime(c.lastSyncAt) + '</td>' +
      '<td><button class="btn btn-green btn-sm" data-act="waClient" data-key="' + c.key + '">WhatsApp</button>' +
      (c.type !== 'lifetime' ? '<button class="btn btn-amber btn-sm" data-act="extendKey" data-key="' + c.key + '">+1 Year</button>' : '') +
      ((c.type !== 'lifetime' && c.status !== 'revoked') ? '<button class="btn btn-amber btn-sm" data-act="convertKey" data-key="' + c.key + '">Lifetime</button>' : '') +
      '<button class="btn btn-blue btn-sm" data-act="resetPc" data-key="' + c.key + '">PC Reset</button>' +
      '<button class="btn btn-blue btn-sm" data-act="resetMobile" data-key="' + c.key + '">Mobile Reset</button>' +
      '<button class="btn btn-ghost btn-sm" data-act="resetAll" data-key="' + c.key + '">Dono Reset</button>' +
      '<button class="btn btn-red btn-sm" data-act="revokeKey" data-key="' + c.key + '">Revoke</button>' +
      '<button class="btn btn-ghost btn-sm" data-act="deleteKey" data-key="' + c.key + '">Delete</button></td></tr>';
  });
  el('rows').innerHTML = rows || '<tr><td colspan="10" class="small">Koi client nahi hai.</td></tr>';
  el('ccount').textContent = list.length;
}
function issueKey(){
  var shop = el('f-shop').value.trim();
  if(!shop){ alert('Shop Name zaroori hai.'); return; }
  var data = { shopName: shop, owner: el('f-owner').value.trim(), phone: el('f-phone').value.trim(), type: el('f-type').value, notes: el('f-notes').value.trim() };
  var beforeKeys = {};
  CLIENTS.forEach(function(c){ beforeKeys[c.key] = true; });
  api('issue', { data: data }, function(r){
    if(!r.ok){ alert(r.error); return; }
    showNewKey(r.key, data.type, data.phone);
  }, function(e){
    recheckList(function(list){
      var f = null;
      list.forEach(function(c){ if(!beforeKeys[c.key]) f = c; });
      return f;
    }, function(c){ showNewKey(c.key, c.type, c.phone); }, function(){ fail(e); });
  });
}
function showNewKey(key, type, phone){
  LAST_KEY = key; LAST_TYPE = type; LAST_PHONE = phone;
  el('newkey-text').textContent = key + ' (' + (type === 'lifetime' ? 'Lifetime' : '1-Year') + ')';
  el('newkey').classList.remove('hidden');
  el('f-shop').value = ''; el('f-owner').value = ''; el('f-phone').value = ''; el('f-notes').value = '';
  load();
}
function recheckList(verify, onFound, onNotFound){
  api('list', {}, function(r){
    if(!r.ok){ onNotFound(); return; }
    var list = r.clients || [];
    var found = verify(list);
    if(found){ CLIENTS = list; onFound(found); } else onNotFound();
  }, onNotFound);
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
  var before = null;
  CLIENTS.forEach(function(c){ if(c.key === key) before = c; });
  var oldExp = before ? Number(before.expiresAt || 0) : 0;
  api('extend', { key: key }, function(r){ if(!r.ok) alert(r.error); else { alert('Extend ho gayi — nayi expiry: ' + fmtDate(r.expiresAt)); load(); } },
  function(e){
    recheckList(function(list){
      var a = null;
      list.forEach(function(c){ if(c.key === key) a = c; });
      return (a && Number(a.expiresAt || 0) > oldExp) ? a : null;
    }, function(a){ alert('Extend ho gayi — nayi expiry: ' + fmtDate(a.expiresAt)); load(); }, function(){ fail(e); });
  });
}
function convertKey(key){
  if(!confirm('Is license ko Lifetime mein convert karein? Ye wapas nahi hoga — expiry hamesha ke liye khatam ho jayegi.')) return;
  api('convertLifetime', { key: key }, function(r){ if(!r.ok) alert(r.error); else { alert('Lifetime mein convert ho gayi — ab is ki koi expiry nahi.'); load(); } },
  function(e){
    recheckList(function(list){
      var a = null;
      list.forEach(function(c){ if(c.key === key) a = c; });
      return (a && a.type === 'lifetime') ? a : null;
    }, function(a){ alert('Lifetime mein convert ho gayi — ab is ki koi expiry nahi.'); load(); }, function(){ fail(e); });
  });
}
function resetMachine(key, device){
  var label = device === 'pc' ? 'PC' : device === 'mobile' ? 'Mobile' : 'dono devices';
  if(!confirm('Is client ka ' + label + ' reset karein? Sirf ' + label + ' dobara activate karna hoga, dusra device chalta rahega.')) return;
  api('resetMachine', { key: key, device: device }, function(r){
    if(!r.ok) alert(r.error);
    else { alert(label + ' reset ho gaya.'); closeDetail(); load(); }
  });
}
function deviceLabel(d, idx){
  if(d.type === 'pc') return 'PC';
  if(d.type === 'mobile') return 'Mobile';
  return 'Device ' + (idx + 1) + ' (purani binding, type maloom nahi)';
}
function devicesHtml(c){
  var list = c.devices || [];
  if(!list.length) return '— (koi device bind nahi hua)';
  return list.map(function(d, i){
    return '<b>' + deviceLabel(d, i) + '</b> — aakhri connect: ' + fmtDateTime(d.lastSeen);
  }).join('<br>');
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
function showDetail(key){
  var c = null;
  CLIENTS.forEach(function(x){ if (x.key === key) c = x; });
  if (!c) return;
  el('detail-title').textContent = c.shopName || 'Client Detail';
  var typeLabel = c.type === 'lifetime' ? 'Lifetime' : '1-Year';
  var h = '<div class="kv">' +
    '<div class="k">Shop</div><div class="v">' + esc(c.shopName) + '</div>' +
    '<div class="k">Owner</div><div class="v">' + esc(c.owner || '—') + '</div>' +
    '<div class="k">Phone</div><div class="v">' + esc(c.phone || '—') + '</div>' +
    '<div class="k">Key</div><div class="v" style="font-family:monospace;font-size:12px">' + esc(c.key) + '</div>' +
    '<div class="k">Type</div><div class="v">' + typeLabel + '</div>' +
    '<div class="k">Status</div><div class="v">' + esc(c.status) + '</div>' +
    '<div class="k">Activated</div><div class="v">' + fmtDate(c.activatedAt) + '</div>' +
    '<div class="k">Expiry</div><div class="v">' + fmtDate(c.expiresAt) + '</div>' +
    '<div class="k">Din baaki</div><div class="v">' + (c.daysLeft == null ? '—' : c.daysLeft) + '</div>' +
    '<div class="k">Devices</div><div class="v">' + devicesHtml(c) + '</div>' +
    '<div class="k">Device count</div><div class="v">' + (c.deviceCount != null ? c.deviceCount + ' / 2' : (c.machineBound ? '1 / 2' : '—')) + '</div>' +
    '<div class="k">Last Sync</div><div class="v">' + fmtSyncTime(c.lastSyncAt) + '</div>' +
    '<div class="k">Last check</div><div class="v">' + fmtDate(c.lastCheck) + '</div>' +
    '<div class="k">Notes</div><div class="v">' + esc(c.notes || '—') + '</div>' +
    '</div>';
  var acts = ACTIVITY.filter(function(a){ return a.key === key; });
  h += '<h2 style="margin-top:16px">Is client ki activity</h2>';
  if (acts.length === 0) {
    h += '<p class="small">Is client ki koi activity nahi hai.</p>';
  } else {
    acts.forEach(function(a){
      h += '<div class="alert-row" style="background:#F8FAF8;border-color:#E2E8E2"><div><div class="dt">' + esc(actText(a)) + (a.detail ? ' — ' + esc(a.detail) : '') + '</div></div><div class="dt">' + fmtDateTime(a.time) + '</div></div>';
    });
  }
  h += '<div style="margin-top:14px;display:flex;gap:6px;flex-wrap:wrap">' +
    '<button class="btn btn-green btn-sm" data-act="waClient" data-key="' + c.key + '">WhatsApp</button>' +
    (c.type !== 'lifetime' ? '<button class="btn btn-amber btn-sm" data-act="extendKey" data-key="' + c.key + '">+1 Year</button>' : '') +
    ((c.type !== 'lifetime' && c.status !== 'revoked') ? '<button class="btn btn-amber btn-sm" data-act="convertKey" data-key="' + c.key + '">Lifetime</button>' : '') +
    '<button class="btn btn-blue btn-sm" data-act="resetPc" data-key="' + c.key + '">PC Reset</button>' +
    '<button class="btn btn-blue btn-sm" data-act="resetMobile" data-key="' + c.key + '">Mobile Reset</button>' +
    '<button class="btn btn-ghost btn-sm" data-act="resetAll" data-key="' + c.key + '">Dono Reset</button>' +
    '<button class="btn btn-red btn-sm" data-act="revokeKey" data-key="' + c.key + '">Revoke</button>' +
    '<button class="btn btn-ghost btn-sm" data-act="deleteKey" data-key="' + c.key + '">Delete</button></div>';
  el('detail-body').innerHTML = h;
  el('detail-modal').classList.remove('hidden');
}
function closeDetail(){
  el('detail-modal').classList.add('hidden');
}
function changePassForm(){
  var o = el('cp-old').value, n = el('cp-new').value;
  if(!o || !n){ el('cp-msg').textContent = 'Dono passcode likhein.'; return; }
  if(n.length < 4){ el('cp-msg').textContent = 'Naya passcode kam az kam 4 harf ka ho.'; return; }
  api('changePasscode', { oldPass: o, newPass: n }, function(r){
    if(!r.ok){ el('cp-msg').textContent = r.error; return; }
    PASS = n;
    el('cp-old').value = ''; el('cp-new').value = '';
    el('cp-msg').textContent = 'Passcode badal gaya.';
  });
}

function onPanelClick(ev){
  var t = ev.target;
  var b = t && t.closest ? t.closest('[data-act]') : null;
  if(!b) return;
  var act = b.getAttribute('data-act');
  var key = b.getAttribute('data-key');
  if(act === 'waReminder') waReminder(key);
  else if(act === 'showDetail') showDetail(key);
  else if(act === 'waClient') waClient(key);
  else if(act === 'extendKey') extendKey(key);
  else if(act === 'convertKey') convertKey(key);
  else if(act === 'resetPc') resetMachine(key, 'pc');
  else if(act === 'resetMobile') resetMachine(key, 'mobile');
  else if(act === 'resetAll') resetMachine(key, 'all');
  else if(act === 'revokeKey') revokeKey(key);
  else if(act === 'deleteKey') deleteKey(key);
}
document.addEventListener('click', onPanelClick);
init();
</script>
</body></html>`;
