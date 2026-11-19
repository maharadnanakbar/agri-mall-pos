# WS3 — Users & Security — INTEGRATION spec

Module file: `modules/users.js` (inline it at the end of the main `<script>` in
`pos-base.html`, before the boot section — same as `modules/license.js`).
Tests: `modules/users.test.js`.

All line numbers below refer to `pos-base.html` as read on 18 Nov 2026
(3,477 lines). Old text is copied verbatim — match it exactly.

## 0. Integration order

1. Inline `users.js`.
2. §1–§2 (seed / migrate / merges) — data model first.
3. §3 (login HTML + auth functions) + §4 (setup).
4. §5 (Settings) + §6 (wipe).
5. §7 (NAV / views) + §8 (permission guards) + §9 (lock checks).
6. §10 (dashboard widget).
7. §11 (test-suite login update) + run `modules/users.test.js`.

## 1. DB collections & field shapes

### 1.1 New collection `users`

```js
{id,            // uid("usr")
 username,      // 3-20 chars [a-z0-9._-], unique (case-insensitive), kabhi nahi badalta
 name,          // display name
 passwordHash,  // salted iterated cyrb53 hex (2000 rounds) — PLAINTEXT KABHI NAHI
 salt,          // per-user random salt
 hashVer,       // 1 = cyrb53 scheme; Phase 4 upgrade (PBKDF2) bumps this
 role,          // 'admin' | 'staff'
 permissions,   // {sell, pay, books, reports, settings} — admin: sab true
 active,        // false = login band (deactivate; delete nahi hota)
 ts}            // Date.now(); har edit par bump
```

### 1.2 New collection `loginHistory`

```js
{id,        // uid("lh")
 userId, username, name,  // username/name snapshot (user deactivate ho to bhi readable)
 loginAt,   // ms timestamp
 logoutAt,  // ms timestamp ya null (abhi login hai)
 ts}        // Date.now()
```
Max 500 entries (nayi upar, purani kat jati hain — `usr_recordLogin`).

### 1.3 Lock fields (on the record itself — sales, payments, purchases, products, customers, suppliers)

```js
locked,       // true/false (undefined = unlocked; koi migration nahi chahiye)
lockedBy,     // userId
lockedByName, // display name
lockedAt,     // ms timestamp
lockReason    // Admin ki likhi wajah
```

### 1.4 Settings

- `settings.startDate` — `"YYYY-MM-DD"`, shop start date. First-run setup me
  `todayStr()` set hoti hai; Settings me editable hai.
- `settings.adminPin` / `settings.staffPin` — **DEPRECATED / UNUSED** after this
  module. `migrateDB` purani installs se ek dafa admin user bana kar in keys
  ko delete kar deta hai (§2.2). Naye `seedDB` me ye keys nahi hain.

### 1.5 Sync

`users` + `loginHistory` normal collections ki tarah sync hote hain:
`mergeLoadDB` (embedded+local), `mergeSheetDB` (sheet pull), `sheetPush`
(whole-DB push — koi Apps Script change nahi chahiye, script poora JSON
store karta hai). Sirf salted hashes sync hote hain, plaintext kabhi nahi.
Tombstones (`recordDelete`) users par bhi lagte hain agar kabhi delete ho
(UI me delete nahi hai — deactivate hi tareeqa hai).

## 2. seedDB / migrateDB / merges

### 2.1 seedDB — OLD (lines 344-360)

```js
function seedDB(){
  return {
    version: APP_VER,
    settings: {
      shopName:"", address:"", phones:"",
      invoicePrefix:"INV",
      adminPin:"1234", staffPin:"0000",
      openingCash:0, autoBackup:false, lastBackupAt:null,
      driveClientId:"", driveLinked:false, driveEmail:"", driveDaily:false, lastDriveAt:null,
      sheetUrl:"", sheetSync:false, lastSheetAt:null,
      dealerLicence:"", logo:"", setupDone:false
    },
    products: SEED_PRODUCTS, customers: [], sales: [], purchases: [],
    payments: [], parked: [], holds: [], tempLedger: [], logs: [], suppliers: []
  };
}
```

### 2.1 seedDB — NEW

```js
function seedDB(){
  return {
    version: APP_VER,
    settings: {
      shopName:"", address:"", phones:"",
      invoicePrefix:"INV",
      startDate:"",
      openingCash:0, autoBackup:false, lastBackupAt:null,
      driveClientId:"", driveLinked:false, driveEmail:"", driveDaily:false, lastDriveAt:null,
      sheetUrl:"", sheetSync:false, lastSheetAt:null,
      dealerLicence:"", logo:"", setupDone:false
    },
    products: SEED_PRODUCTS, customers: [], sales: [], purchases: [],
    payments: [], parked: [], holds: [], tempLedger: [], logs: [], suppliers: [],
    users: [], loginHistory: []
  };
}
```

### 2.2 migrateDB — OLD (line 414)

```js
  ["holds","tempLedger","products","customers","sales","purchases","payments","parked","logs","suppliers","deleted"].forEach(k=>{ if(!DB[k]) DB[k]=[]; });
```

### 2.2 migrateDB — NEW

```js
  ["holds","tempLedger","products","customers","sales","purchases","payments","parked","logs","suppliers","deleted","users","loginHistory"].forEach(k=>{ if(!DB[k]) DB[k]=[]; });
  // WS3: purani install (PIN login) se upgrade — adminPin se pehla admin user
  // banao (password = purana Admin PIN), phir PIN keys hata do.
  if(DB.settings.setupDone && (!DB.users || !DB.users.length) && DB.settings.adminPin){
    try{ Users.createFirstAdmin(String(DB.settings.adminPin)); }catch(e){}
  }
  if(DB.users && DB.users.length && (DB.settings.adminPin !== undefined || DB.settings.staffPin !== undefined)){
    delete DB.settings.adminPin; delete DB.settings.staffPin;
  }
```

### 2.3 migrateDB settings defaults — OLD

```js
  if(s.setupDone===undefined) s.setupDone=!!s.shopName;
```

### 2.3 migrateDB settings defaults — NEW

```js
  if(s.setupDone===undefined) s.setupDone=!!s.shopName;
  // WS3: startDate na ho to sab se purani entry ki date (upgrade par purani
  // entries "start se pehle" flag na hon); data na ho to aaj ki date.
  if(!s.startDate){
    var _d=[]; ["sales","payments","purchases"].forEach(function(k){ (DB[k]||[]).forEach(function(r){ if(r&&r.date) _d.push(r.date); }); });
    _d.sort(); s.startDate=_d.length?_d[0]:todayStr();
  }
```

### 2.4 mergeLoadDB — OLD

```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","logs"].forEach(k=>{
```

### 2.4 mergeLoadDB — NEW

```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","logs","users","loginHistory"].forEach(k=>{
```

### 2.5 mergeSheetDB — OLD

```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","logs"].forEach(k=>{
    DB[k]=mergeList(local[k], remote[k]);
  });
```

### 2.5 mergeSheetDB — NEW

```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","logs","users","loginHistory"].forEach(k=>{
    DB[k]=mergeList(local[k], remote[k]);
  });
```

### 2.6 Tombstone filter — OLD (ye exact line 3 jagah hai: mergeLoadDB, applyTombstones, mergeSheetDB — TEENON badlein)

```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","products"].forEach(k=>{
```

### 2.6 Tombstone filter — NEW (all 3 occurrences)

```js
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","products","users","loginHistory"].forEach(k=>{
```

NOTE: embedded-db seed JSON (line 309) me `users`/`loginHistory`/`startDate`
add karna optional hai — `migrateDB` missing collections khud bana leta hai.

## 3. Login rework (PIN tabs → username + password)

### 3.1 Login-screen HTML — OLD (lines 231-243)

```html
      <div class="tabs">
        <button id="tab-admin" class="on" onclick="loginTab('admin')">Admin PIN</button>
        <button id="tab-staff" onclick="loginTab('staff')">Staff Login</button>
      </div>
      <h2 id="login-title">Admin Login</h2>
      <div class="sub">Enter your PIN to continue.</div>
      <label>Apna naam</label>
      <select id="login-name" onchange="loginNameOther(this)"><option value="Shop Owner">Shop Owner</option><option value="__other">Other (naam likhein)</option></select>
      <input id="login-name-other" placeholder="Apna naam likhein" style="display:none;margin-top:6px">
      <label>PIN</label>
      <input type="password" id="login-pin" inputmode="numeric" placeholder="Enter PIN" onkeydown="if(event.key==='Enter')doLogin()">
      <button class="btn btn-green btn-block mt" onclick="doLogin()">➞ Login</button>
      <div class="pin-note" id="pin-note">Default Admin PIN is <b>1234</b> — change it in Settings after first login.</div>
```

### 3.1 Login-screen HTML — NEW

```html
      <h2 id="login-title">Login</h2>
      <div class="sub">Apne username aur password se login karein.</div>
      <label>Username</label>
      <input id="login-user" placeholder="e.g. admin" autocomplete="username" onkeydown="if(event.key==='Enter'){document.getElementById('login-pass').focus()}">
      <label>Password</label>
      <input type="password" id="login-pass" placeholder="Password" autocomplete="current-password" onkeydown="if(event.key==='Enter')doLogin()">
      <button class="btn btn-green btn-block mt" onclick="doLogin()">➞ Login</button>
```

(Brandmark/logo wali lines 213-230 untouched rehti hain.)

### 3.2 Auth block — DELETE these functions entirely (lines 772-784)

```js
let session = null, loginMode = "admin", hideAmounts = false;
function loginTab(m){
  loginMode = m;
  document.getElementById("tab-admin").className = m==="admin"?"on":"";
  document.getElementById("tab-staff").className = m==="staff"?"on":"";
  document.getElementById("login-title").textContent = m==="admin"?"Admin Login":"Staff Login";
  document.getElementById("login-pin").value = "";
  document.getElementById("login-pin").focus();
}
function loginNameOther(sel){ const o=document.getElementById("login-name-other"); if(o) o.style.display = sel.value==="__other"?"":"none"; }
function loginName(){ const s=document.getElementById("login-name"); if(!s) return ""; if(s.value==="__other"){ const o=document.getElementById("login-name-other"); return o?o.value.trim():""; } return s.value; }
function hideDefaultPinNote(){ try{ const el=document.getElementById("pin-note"); if(el && DB.settings && DB.settings.adminPin!=="1234") el.style.display="none"; }catch(e){} }
```

### 3.2 Auth block — NEW (sirf session line rehti hai)

```js
let session = null, hideAmounts = false;
```

(`hideDefaultPinNote()` ki calls bhi hatani hain: doLogin me, saveSetup me,
boot handler me — neeche har jagah new text me wo call nahi hai.)

### 3.3 isAdmin — NO CHANGE

```js
function isAdmin(){ return !!(session && session.role==="admin"); }
```

Body waisi hi rehti hai — naye session me `role` field waisa hi hai
(`'admin'` / `'staff'`). Koi edit nahi chahiye.

### 3.4 doLogin — OLD (lines 785-802)

```js
function doLogin(){
  const pin = document.getElementById("login-pin").value.trim();
  const s = DB.settings;
  const ok = loginMode==="admin" ? pin===s.adminPin : pin===s.staffPin;
  if(!ok){ toast("Ghalat PIN.", "err"); return; }
  session = {role: loginMode, name: loginName(), at: Date.now()};
  try{ sessionStorage.setItem("pos_user", JSON.stringify(session)); }catch(e){}
  document.getElementById("login-screen").classList.add("hidden");
  document.getElementById("app").classList.remove("hidden");
  document.getElementById("side-user").textContent = "Logged in: " + (session.name||"") + " (" + (loginMode==="admin"?"Admin":"Staff") + ")";
  document.body.classList.toggle("staff", loginMode!=="admin");
  log("Login", loginMode);
  applySettings(); buildNav(); go("dashboard");
  checkBackupBanner(); hideDefaultPinNote();
  try{ if(sessionStorage.getItem("pos_autolock_parked")){ sessionStorage.removeItem("pos_autolock_parked"); setTimeout(function(){ toast("20 minute baad auto-lock — khula bill Parked me save kar diya gaya.", "ok"); }, 600); } }catch(e){}
  if(loadedFromFile){ loadedFromFile=false; toast("File me save hua data load ho gaya.", "ok"); }
  try{ const sc=sheetCfg(); if(sc.url&&sc.on){ sheetPull(true); } }catch(e){}
  if(s.adminPin==="1234" && loginMode==="admin") setTimeout(()=>toast("Default PIN 1234 hai — Settings me zaroor change karein!","err"), 800);
}
```

### 3.4 doLogin — NEW

```js
function doLogin(){
  const username = (document.getElementById("login-user").value||"").trim();
  const password = document.getElementById("login-pass").value||"";
  const user = Users.findByUsername(username);
  if(!user || !user.active || !Users.verify(password, user)){
    log("Login failed", username||"(khaali)");
    toast("Ghalat username ya password.", "err");
    const lp=document.getElementById("login-pass"); if(lp){ lp.value=""; lp.focus(); }
    return;
  }
  session = {userId:user.id, username:user.username, name:user.name, role:user.role,
             permissions: (user.role==="admin"? Users.allPerms() : (user.permissions||Users.defaultStaffPerms())),
             at: Date.now()};
  try{ sessionStorage.setItem("pos_user", JSON.stringify(session)); }catch(e){}
  document.getElementById("login-screen").classList.add("hidden");
  document.getElementById("app").classList.remove("hidden");
  document.getElementById("side-user").textContent = "Logged in: " + session.name + " (" + (session.role==="admin"?"Admin":"Staff") + ")";
  document.body.classList.toggle("staff", session.role!=="admin");
  log("Login", user.username);
  Users.recordLogin(user);
  applySettings(); buildNav(); go("dashboard");
  checkBackupBanner();
  try{ if(sessionStorage.getItem("pos_autolock_parked")){ sessionStorage.removeItem("pos_autolock_parked"); setTimeout(function(){ toast("20 minute baad auto-lock — khula bill Parked me save kar diya gaya.", "ok"); }, 600); } }catch(e){}
  if(loadedFromFile){ loadedFromFile=false; toast("File me save hua data load ho gaya.", "ok"); }
  try{ const sc=sheetCfg(); if(sc.url&&sc.on){ sheetPull(true); } }catch(e){}
}
```

Notes: failed login par generic message (username maujood hai ya nahi — ye
nahi bataya jata). Default-PIN warning toast khatam (default PIN ab hai hi
nahi). `log("Login", ...)` ab username record karta hai.

### 3.5 logout — OLD (lines 804-812)

```js
function logout(){
  log("Logout", session?session.role:"");   document.body.classList.remove("staff");
  saveDB(); session = null;
  try{ sessionStorage.removeItem("pos_user"); }catch(e){}
  document.getElementById("app").classList.add("hidden");
  document.getElementById("login-screen").classList.remove("hidden");
  document.getElementById("login-pin").value = "";
}
```

### 3.5 logout — NEW

```js
function logout(){
  log("Logout", session?session.username:"");
  try{ Users.recordLogout(); }catch(e){}
  document.body.classList.remove("staff");
  saveDB(); session = null;
  try{ sessionStorage.removeItem("pos_user"); }catch(e){}
  document.getElementById("app").classList.add("hidden");
  document.getElementById("login-screen").classList.remove("hidden");
  const lu=document.getElementById("login-user"); if(lu) lu.value="";
  const lp=document.getElementById("login-pass"); if(lp) lp.value="";
  if(lu) lu.focus();
}
```

`recordLogout()` session clear hone SE PEHLE call hota hai (userId chahiye).
20-minute auto-lock bhi `logout()` se guzarta hai, is liye auto-lock logout
bhi login history me record hota hai. Auto-lock timer code me koi change
nahi hai.

### 3.6 Boot session restore — OLD (lines 3439-3460, relevant hissa)

```js
window.addEventListener("DOMContentLoaded", ()=>{
  loadDB(); applySettings(); hideDefaultPinNote();
```

```js
  try{
    const su=sessionStorage.getItem("pos_user");
    if(su && DB.settings.setupDone){ session=JSON.parse(su);
      document.getElementById("login-screen").classList.add("hidden");
      document.getElementById("app").classList.remove("hidden");
      document.getElementById("side-user").textContent="Logged in: "+(session.name||"")+" ("+(session.role==="admin"?"Admin":"Staff")+")";
      document.body.classList.toggle("staff", session.role!=="admin");
      buildNav(); vHist=[]; vHistI=-1; go("dashboard"); checkBackupBanner();
    }
  }catch(e){}
  const lp=document.getElementById("login-pin"); if(lp) lp.focus();
```

### 3.6 Boot session restore — NEW

```js
window.addEventListener("DOMContentLoaded", ()=>{
  loadDB(); applySettings();
```

```js
  try{
    const su=sessionStorage.getItem("pos_user");
    if(su && DB.settings.setupDone){
      const _restored=JSON.parse(su);
      const _u=_restored && _restored.userId ? Users.findById(_restored.userId) : null;
      // Purana (PIN-era) session ya deactivate/demote hua user → dobara login
      if(_u && _u.active && _u.role===_restored.role){
        session=_restored;
        session.permissions = (_u.role==="admin"? Users.allPerms() : (_u.permissions||Users.defaultStaffPerms()));
        document.getElementById("login-screen").classList.add("hidden");
        document.getElementById("app").classList.remove("hidden");
        document.getElementById("side-user").textContent="Logged in: "+(session.name||"")+" ("+(session.role==="admin"?"Admin":"Staff")+")";
        document.body.classList.toggle("staff", session.role!=="admin");
        buildNav(); vHist=[]; vHistI=-1; go("dashboard"); checkBackupBanner();
      } else { try{ sessionStorage.removeItem("pos_user"); }catch(e2){} }
    }
  }catch(e){}
  const lu=document.getElementById("login-user"); if(lu) lu.focus();
```

NOTE: upgrade ke baad pehli dafa har user ko dobara login karna hoga
(purana session shape me `userId` nahi hota — ye one-time hai, jaan boojh kar).

## 4. First-run setup — pehla Admin user

### 4.1 Setup HTML — OLD (line ~258)

```html
    <div class="mb"><label>Admin PIN (4+ digits) *</label><input id="su-pin" type="password" inputmode="numeric" placeholder="e.g. 1234"></div>
```

### 4.1 Setup HTML — NEW (id `su-pin` waisa hi — saveSetup wahi parhta hai)

```html
    <div class="mb"><label>Admin Password (kam az kam 4 harf) *</label><input id="su-pin" type="password" placeholder="e.g. admin1234" autocomplete="new-password"></div>
```

### 4.2 saveSetup — OLD (lines 3417-3436)

```js
function saveSetup(){
  const name=document.getElementById("su-name").value.trim();
  const pin=document.getElementById("su-pin").value.trim();
  if(!name){ toast("Shop Name zaroori hai.", "err"); return; }
  if(!/^\d{4,}$/.test(pin)){ toast("Admin PIN kam az kam 4 digits ka hona chahiye.", "err"); return; }
  DB.settings.shopName=name;
  DB.settings.phones=document.getElementById("su-phones").value.trim();
  DB.settings.address=document.getElementById("su-addr").value.trim();
  DB.settings.dealerLicence=document.getElementById("su-licence").value.trim();
  DB.settings.invoicePrefix=document.getElementById("su-prefix").value.trim()||"INV";
  DB.settings.openingCash=Number(document.getElementById("su-cash").value)||0;
  DB.settings.adminPin=pin;
  DB.settings.setupDone=true;
  log("Shop setup completed", name);
  saveDB(); applySettings(); hideDefaultPinNote();
  document.getElementById("setup-screen").classList.add("hidden");
  document.getElementById("login-screen").classList.remove("hidden");
  const lp=document.getElementById("login-pin"); if(lp) lp.focus();
  toast("Setup mukammal — ab Admin PIN se login karein.", "ok");
}
```

### 4.2 saveSetup — NEW

```js
function saveSetup(){
  const name=document.getElementById("su-name").value.trim();
  const pin=document.getElementById("su-pin").value.trim();
  if(!name){ toast("Shop Name zaroori hai.", "err"); return; }
  if(pin.length<4){ toast("Admin Password kam az kam 4 harf ka hona chahiye.", "err"); return; }
  DB.settings.shopName=name;
  DB.settings.phones=document.getElementById("su-phones").value.trim();
  DB.settings.address=document.getElementById("su-addr").value.trim();
  DB.settings.dealerLicence=document.getElementById("su-licence").value.trim();
  DB.settings.invoicePrefix=document.getElementById("su-prefix").value.trim()||"INV";
  DB.settings.openingCash=Number(document.getElementById("su-cash").value)||0;
  DB.settings.startDate=todayStr();
  DB.settings.setupDone=true;
  Users.createFirstAdmin(pin); // username 'admin', salted hash — plaintext kabhi store nahi hota
  log("Shop setup completed", name);
  saveDB(); applySettings();
  document.getElementById("setup-screen").classList.add("hidden");
  document.getElementById("login-screen").classList.remove("hidden");
  const lu=document.getElementById("login-user"); if(lu) lu.focus();
  toast("Setup mukammal — ab username 'admin' se login karein.", "ok");
}
```

## 5. Settings — "Change PINs" ki jagah Users + Start Date

### 5.1 vSettings PIN section — OLD

```js
    <hr class="sep"><h3>Change PINs</h3>
    <div class="grid2"><div><label>Admin PIN</label><input id="s-apin" value="${esc(s.adminPin)}"></div><div><label>Staff PIN</label><input id="s-spin" value="${esc(s.staffPin)}"></div></div>
    <button class="btn btn-amber mt" onclick="savePins()">Update PINs</button>
```

### 5.1 vSettings PIN section — NEW

```js
    <hr class="sep"><h3>Users &amp; Passwords</h3>
    <p class="small mb">Har user ka apna username + password hai. Users add/edit, password reset aur permissions <b>Users</b> view se hote hain (Admin only).</p>
    <button class="btn btn-blue mt" onclick="go('users')">👥 Users kholein</button>
    <hr class="sep"><h3>Shop Start Date</h3>
    <p class="small mb">Is date se pehle ki entries dashboard par flag hoti hain (Date Check).</p>
    <div><label>Shop Start Date</label><input id="s-startdate" type="date" value="${esc(s.startDate||"")}"></div>
```

### 5.2 savePins — DELETE entirely (lines 3285-3294)

```js
function savePins(){
  if(!isAdmin()){ toast("Sirf Admin PIN badal sakta hai.", "err"); return; }
  const a=document.getElementById("s-apin").value.trim(), b=document.getElementById("s-spin").value.trim();
  if(!/^\d{4}$/.test(a)||!/^\d{4}$/.test(b)){ toast("PIN 4 hindson ka hona chahiye (sirf 0-9).", "err"); return; }
  if(a===b){ toast("Admin aur Staff PIN alag alag rakhein.", "err"); return; }
  DB.settings.adminPin=a; DB.settings.staffPin=b;
  log("PINs changed",""); saveDB(); toast("PINs updated.", "ok"); render();
}
```

### 5.3 saveSettings guard + startDate save — OLD

```js
function saveSettings(){
  if(!isAdmin()){ toast("Sirf Admin settings badal sakta hai.", "err"); return; }
```

```js
  DB.settings.sheetUrl=document.getElementById("s-sheeturl").value.trim();
```

### 5.3 saveSettings guard + startDate save — NEW

```js
function saveSettings(){
  if(!usr_require("settings")) return;
```

```js
  const _sd=document.getElementById("s-startdate").value;
  if(_sd && _sd>todayStr()){ toast("Start date future me nahi ho sakti.", "err"); return; }
  if(_sd) DB.settings.startDate=_sd;
  DB.settings.sheetUrl=document.getElementById("s-sheeturl").value.trim();
```

## 6. Danger Zone (wipeAll / doWipeAll) — PIN ki jagah password, users bachenge

### 6.1 wipeAll modal label — OLD

```js
  '<label>Admin PIN</label><input type="password" id="wipe-pin" placeholder="Admin PIN" inputmode="numeric" autocomplete="off">'+
```

### 6.1 wipeAll modal label — NEW

```js
  '<label>Apna Password</label><input type="password" id="wipe-pin" placeholder="Apna password" autocomplete="off">'+
```

### 6.2 wipeAll summary — OLD (optional, recommended)

```js
  '<tr><td>Purchases</td><td class="num"><b>'+DB.purchases.length+'</b></td></tr>'+
```

### 6.2 wipeAll summary — NEW

```js
  '<tr><td>Purchases</td><td class="num"><b>'+DB.purchases.length+'</b></td></tr>'+
  '<tr><td>Users (bach jayenge — login ke liye zaroori)</td><td class="num"><b>'+(DB.users||[]).length+'</b></td></tr>'+
```

### 6.3 doWipeAll password check — OLD

```js
  if(pin!==DB.settings.adminPin){ toast("Ghalat Admin PIN.", "err"); return; }
```

### 6.3 doWipeAll password check — NEW

```js
  const _me=usr_sessionUser();
  if(!_me || !usr_verifyPassword(pin, _me)){ toast("Ghalat password.", "err"); return; }
```

### 6.4 doWipeAll preserve — OLD

```js
    const pins={adminPin:DB.settings.adminPin, staffPin:DB.settings.staffPin};
    const shop={shopName:DB.settings.shopName, address:DB.settings.address, phones:DB.settings.phones, invoicePrefix:DB.settings.invoicePrefix};
    const bakAt=DB.settings.lastBackupAt;
    DB=seedDB(); Object.assign(DB.settings, pins, shop); DB.settings.lastBackupAt=bakAt; saveDB();
```

### 6.4 doWipeAll preserve — NEW (users + startDate bachte hain, warna wipe ke baad koi login nahi kar sakega)

```js
    const keepUsers=DB.users||[];
    const shop={shopName:DB.settings.shopName, address:DB.settings.address, phones:DB.settings.phones, invoicePrefix:DB.settings.invoicePrefix};
    const bakAt=DB.settings.lastBackupAt, keepStart=DB.settings.startDate;
    DB=seedDB(); Object.assign(DB.settings, shop); DB.settings.lastBackupAt=bakAt; DB.settings.startDate=keepStart; DB.users=keepUsers; saveDB();
```

## 7. NAV / views wiring

### 7.1 NAV entries — OLD

```js
  {id:"logs",      label:"Logs",      ic:"\uD83D\uDCCB"},
  {id:"settings",  label:"Settings",  ic:"\u2699\ufe0f"}
```

### 7.1 NAV entries — NEW (users/loginhistory/sysinfo Admin-only — `usr_navVisible` filter karta hai; datecheck sidebar me NAHI — sirf dashboard widget + System Info se khulta hai)

```js
  {id:"logs",      label:"Logs",      ic:"\uD83D\uDCCB"},
  {id:"users",     label:"Users",     ic:"\uD83D\uDC65"},
  {id:"loginhistory", label:"Login History", ic:"\uD83D\uDD50"},
  {id:"sysinfo",   label:"System Info", ic:"\uD83D\uDDA5\uFE0F"},
  {id:"settings",  label:"Settings",  ic:"\u2699\ufe0f"}
```

### 7.2 buildNav filter — OLD

```js
  document.getElementById("nav").innerHTML = NAV.filter(n=>isAdmin()||["settings","reports","logs"].indexOf(n.id)<0).map(n=>
```

### 7.2 buildNav filter — NEW

```js
  document.getElementById("nav").innerHTML = NAV.filter(n=>usr_navVisible(n.id)).map(n=>
```

`usr_navVisible(id)` — `users.js` me hai:
- `settings` → `usr_can("settings")`; `reports` → `usr_can("reports")`
- `users` / `loginhistory` / `sysinfo` / `logs` → Admin only
- `accounts` / `payments` → `usr_can("books")`
- `newsale` / `parked` → `usr_can("sell")`
- baqi sab → visible

### 7.3 showView gate — OLD

```js
  if(!isAdmin() && ["settings","reports","logs"].indexOf(view)>=0){ toast("Ye sirf Admin dekh sakta hai.", "err"); view="dashboard"; }
```

### 7.3 showView gate — NEW (button chhupana kaafi nahi — view-level block bhi permission se)

```js
  if(!usr_navVisible(view)){ toast("Is page ki ijazat nahi hai.", "err"); view="dashboard"; }
```

### 7.4 render() view map — OLD

```js
  const V = {dashboard:vDashboard, newsale:vNewSale, parked:vParked, sales:vSales, accounts:vAccounts,
             inventory:vInventory, purchases:vPurchases, suppliers:vSuppliers, payments:vPayments, reports:vReports,
             logs:vLogs, settings:vSettings, holds:vHolds, templedger:vTempLedger};
```

### 7.4 render() view map — NEW

```js
  const V = {dashboard:vDashboard, newsale:vNewSale, parked:vParked, sales:vSales, accounts:vAccounts,
             inventory:vInventory, purchases:vPurchases, suppliers:vSuppliers, payments:vPayments, reports:vReports,
             logs:vLogs, settings:vSettings, holds:vHolds, templedger:vTempLedger,
             users:usr_vUsers, loginhistory:usr_vLoginHistory, sysinfo:usr_vSysInfo, datecheck:usr_vDateCheck};
```

### 7.5 MAIN_VIEWS — OLD

```js
const MAIN_VIEWS = ["dashboard","parked","payments","sales","holds","templedger","accounts","inventory","purchases","suppliers","reports","logs","settings"];
```

### 7.5 MAIN_VIEWS — NEW

```js
const MAIN_VIEWS = ["dashboard","parked","payments","sales","holds","templedger","accounts","inventory","purchases","suppliers","reports","logs","settings","users","loginhistory","sysinfo","datecheck"];
```

### 7.6 View titles — OLD

```js
  const titles = {dashboard:"Dashboard", newsale:"New Sale", parked:"Parked Sales", sales:"Sales", accounts:"Accounts (Khata)", inventory:"Inventory", purchases:"Purchases", suppliers:"Suppliers", payments:"Payments", reports:"Reports", logs:"Logs", settings:"Settings", holds:"Hold Customer Stock", templedger:"Temp Ledger"};
```

### 7.6 View titles — NEW

```js
  const titles = {dashboard:"Dashboard", newsale:"New Sale", parked:"Parked Sales", sales:"Sales", accounts:"Accounts (Khata)", inventory:"Inventory", purchases:"Purchases", suppliers:"Suppliers", payments:"Payments", reports:"Reports", logs:"Logs", settings:"Settings", holds:"Hold Customer Stock", templedger:"Temp Ledger", users:"Users", loginhistory:"Login History", sysinfo:"System Info", datecheck:"Date Check"};
```

## 8. Permission guards (function level — sirf button chhupana nahi)

`usr_require(perm)` khud "ijazat nahi hai" toast dikhata hai aur `false`
return karta hai. Admin ko har permission hoti hai (`usr_can` me).

| Function | Guard | Note |
|---|---|---|
| `saveSale` | `usr_require("sell")` | nayi + edit sale dono (edit bhi `saveSale` se hoti hai) |
| `editSale` | `usr_require("sell")` + lock check | draft kholne se pehle |
| `openPayment` | `usr_require("pay")` + lock check (edit) | modal kholne se pehle |
| `savePayment` | `usr_require("pay")` | defense-in-depth (direct call bhi block) |
| `saveAccount` | `usr_require("books")` + lock check (edit) | khata create/edit |
| `saveSettings` | `usr_require("settings")` | §5.3 me ho gaya |
| `savePurchase` | `isAdmin()` — UNCHANGED | 5 permissions me purchase nahi hai; purchase Admin-only rehta hai (open question §12) |
| `saveProduct` / `saveSupplier` | `isAdmin()` — UNCHANGED | pehle se Admin-only; sirf lock check add (§9) |
| Deletes (`delSale` etc.) | `isAdmin()` — UNCHANGED | pehle se Admin-only; sirf lock check add (§9) |
| Views | `usr_navVisible` (§7.2–7.3) | nav filter + showView block |

### 8.1 saveSale — OLD

```js
function saveSale(doPrint){
  if(!draft.items.length){ toast("Bill khaali hai.", "err"); return; }
```

### 8.1 saveSale — NEW

```js
function saveSale(doPrint){
  if(!usr_require("sell")) return;
  if(!draft.items.length){ toast("Bill khaali hai.", "err"); return; }
```

### 8.2 editSale — OLD

```js
function editSale(id){
  const s=DB.sales.find(x=>x.id===id); if(!s) return;
```

### 8.2 editSale — NEW

```js
function editSale(id){
  if(!usr_require("sell")) return;
  const s=DB.sales.find(x=>x.id===id); if(!s) return;
  if(!usr_lockCheck(s, "sale")) return;
```

### 8.3 openPayment — OLD

```js
function openPayment(type, accountId, editId, kind){
  payType=type||"in";
  payEditId=editId||null;
  const ep=payEditId?DB.payments.find(x=>x.id===payEditId):null;
```

### 8.3 openPayment — NEW

```js
function openPayment(type, accountId, editId, kind){
  if(!usr_require("pay")) return;
  payType=type||"in";
  payEditId=editId||null;
  const ep=payEditId?DB.payments.find(x=>x.id===payEditId):null;
  if(ep && !usr_lockCheck(ep, "payment")) return;
```

### 8.4 savePayment — OLD

```js
function savePayment(doPrint){
  const amt=Math.round(Number(document.getElementById("p-amt").value)||0);
```

### 8.4 savePayment — NEW

```js
function savePayment(doPrint){
  if(!usr_require("pay")) return;
  const amt=Math.round(Number(document.getElementById("p-amt").value)||0);
```

### 8.5 saveAccount — OLD

```js
function saveAccount(id){
  const g=x=>document.getElementById(x).value.trim();
```

### 8.5 saveAccount — NEW

```js
function saveAccount(id){
  if(!usr_require("books")) return;
  if(id){ const _c=custById(id); if(_c && !usr_lockCheck(_c, "account")) return; }
  const g=x=>document.getElementById(x).value.trim();
```

## 9. Record-lock checks (edit/delete entry points)

Pattern har jagah ek hai: record milne ke foran baad
`if(!usr_lockCheck(rec, "<type>")) return;` — locked ho to wazeh message
(wajah + kisne lock kiya) ke saath ruk jata hai. `usr_lockCheck` khud
toast dikhata hai.

### 9.1 saveSale edit path — OLD

```js
  const editOld = draft.editSaleId ? DB.sales.find(x=>x.id===draft.editSaleId) : null;
```

### 9.1 saveSale edit path — NEW

```js
  const editOld = draft.editSaleId ? DB.sales.find(x=>x.id===draft.editSaleId) : null;
  if(editOld && !usr_lockCheck(editOld, "sale")) return;
```

### 9.2 delSale — OLD

```js
  const i=DB.sales.findIndex(s=>s.id===id); if(i<0) return;
  const s=DB.sales[i];
```

### 9.2 delSale — NEW

```js
  const i=DB.sales.findIndex(s=>s.id===id); if(i<0) return;
  const s=DB.sales[i];
  if(!usr_lockCheck(s, "sale")) return;
```

### 9.3 delPayment — OLD

```js
  const i=DB.payments.findIndex(p=>p.id===id); if(i<0) return;
  const p=DB.payments[i];
```

### 9.3 delPayment — NEW

```js
  const i=DB.payments.findIndex(p=>p.id===id); if(i<0) return;
  const p=DB.payments[i];
  if(!usr_lockCheck(p, "payment")) return;
```

### 9.4 delPurchase — OLD

```js
  const i=DB.purchases.findIndex(x=>x.id===id); if(i<0) return;
  const o=DB.purchases[i];
```

### 9.4 delPurchase — NEW

```js
  const i=DB.purchases.findIndex(x=>x.id===id); if(i<0) return;
  const o=DB.purchases[i];
  if(!usr_lockCheck(o, "purchase")) return;
```

### 9.5 delProduct — OLD

```js
  const i=DB.products.findIndex(p=>p.id===id); if(i<0) return;
  const p=DB.products[i];
```

### 9.5 delProduct — NEW

```js
  const i=DB.products.findIndex(p=>p.id===id); if(i<0) return;
  const p=DB.products[i];
  if(!usr_lockCheck(p, "product")) return;
```

### 9.6 delAccount — OLD

```js
  const i=DB.customers.findIndex(c=>c.id===id); if(i<0) return;
  const c=DB.customers[i];
```

### 9.6 delAccount — NEW

```js
  const i=DB.customers.findIndex(c=>c.id===id); if(i<0) return;
  const c=DB.customers[i];
  if(!usr_lockCheck(c, "account")) return;
```

### 9.7 delSupplier — OLD

```js
  const s=supById(id); if(!s) return;
```

### 9.7 delSupplier — NEW

```js
  const s=supById(id); if(!s) return;
  if(!usr_lockCheck(s, "supplier")) return;
```

### 9.8 returnSale — OLD

```js
function returnSale(id){
  if(!isAdmin()){ toast("Sirf Admin return kar sakta hai.", "err"); return; }
  const s=DB.sales.find(x=>x.id===id); if(!s) return;
```

### 9.8 returnSale — NEW

```js
function returnSale(id){
  if(!isAdmin()){ toast("Sirf Admin return kar sakta hai.", "err"); return; }
  const s=DB.sales.find(x=>x.id===id); if(!s) return;
  if(!usr_lockCheck(s, "sale")) return;
```

### 9.9 editPurchase — OLD

```js
function editPurchase(id){ openPurchase(id); }
```

### 9.9 editPurchase — NEW

```js
function editPurchase(id){ const o=DB.purchases.find(x=>x.id===id); if(o && !usr_lockCheck(o, "purchase")) return; openPurchase(id); }
```

### 9.10 saveProduct — OLD

```js
function saveProduct(id){
  if(!isAdmin()){ toast("Sirf Admin product add/edit kar sakta hai.", "err"); return; }
```

### 9.10 saveProduct — NEW

```js
function saveProduct(id){
  if(!isAdmin()){ toast("Sirf Admin product add/edit kar sakta hai.", "err"); return; }
  if(id){ const _p=prodById(id); if(_p && !usr_lockCheck(_p, "product")) return; }
```

### 9.11 saveSupplier — OLD

```js
function saveSupplier(id){
  if(!isAdmin()){ toast("Sirf Admin supplier add/edit kar sakta hai.", "err"); return; }
```

### 9.11 saveSupplier — NEW

```js
function saveSupplier(id){
  if(!isAdmin()){ toast("Sirf Admin supplier add/edit kar sakta hai.", "err"); return; }
  if(id){ const _s=supById(id); if(_s && !usr_lockCheck(_s, "supplier")) return; }
```

### 9.12 Lock checks — PATTERN points (exact body is waqt capture nahi ki gayi; integrator record lookup ke foran baad ye ek line add kare)

- `receivePurchase(id)` — purchase milne ke baad: `if(!usr_lockCheck(o, "purchase")) return;`
- `returnPurchase(id)` — purchase milne ke baad: `if(!usr_lockCheck(o, "purchase")) return;`
- `toggleProductActive(id)` — product milne ke baad: `if(!usr_lockCheck(p, "product")) return;`
- `closeSeason(id)` — customer milne ke baad: `if(!usr_lockCheck(c, "account")) return;`

### 9.13 Lock/unlock buttons in list views (integrator adds)

Har list view ki row actions me (Admin ko nazar aane wali):
`'<button class="btn btn-ghost btn-sm" onclick="usr_lockModal(\''+COLL+'\',\''+rec.id+'\')">🔒</button>'`
jahan COLL = `'sales'` (vSales), `'payments'` (vPayments), `'purchases'`
(vPurchases), `'products'` (vInventory), `'customers'` (vAccounts /
vAccountLedger). Locked record ki row me `usr_lockBadge(rec)` bhi dikhayein
(naam ke saath). `usr_lockModal` khud lock/unlock dono handle karta hai
(modal me wajah input ya unlock confirm).

## 10. Dashboard widget (Date Check)

### 10.1 vDashboard — OLD

```js
  return `
  
  <div class="grid4 mb">
```

### 10.1 vDashboard — NEW

```js
  return `
  ${usr_dateWidget()}
  <div class="grid4 mb">
```

`usr_dateWidget()` sirf tab HTML deta hai jab koi date issue ho (warna `""`),
aur ye `.card` hai, `.stat` nahi — dashboard ke 15 `.stat` cards wale test
me koi change nahi chahiye. Click → `go('datecheck')`.

## 11. Test-suite login update (test-frontend.js — INTEGRATOR kare)

Base suite PIN se login karti hai (`login-pin` / `login-name`) — ye IDs ab
nahi hain. Teen jagah badalni hain:

### 11.1 Admin login (~line 42-45) — OLD

```js
    // v1.3.4: log in as admin so the suite tests the full (admin) nav + settings/reports
    doc.getElementById('login-name').value = 'Shop Owner';
    doc.getElementById('login-pin').value = '1234';
    window.doLogin();
    await wait(400);
    ok('admin login sets session with name', window.eval('session && session.role') === 'admin' && window.eval('session && session.name') === 'Shop Owner');
```

### 11.1 Admin login — NEW

```js
    // WS3: PIN login replaced by username+password; first admin = setup password
    window.eval(`DB.settings.setupDone = true; Users.createFirstAdmin('1234');`);
    doc.getElementById('login-user').value = 'admin';
    doc.getElementById('login-pass').value = '1234';
    window.doLogin();
    await wait(400);
    ok('admin login sets session with name', window.eval('session && session.role') === 'admin' && window.eval('session && session.username') === 'admin');
```

### 11.2 Staff login (~line 299-300) — OLD

```js
      doc.getElementById('login-pin').value = '0000';
      window.doLogin();
```

### 11.2 Staff login — NEW (pehle staff user banao, phir us se login)

```js
      window.eval(`Users.createUser({username:'staff1', name:'Staff One', password:'0000', role:'staff'}, {system:true});`);
      doc.getElementById('login-user').value = 'staff1';
      doc.getElementById('login-pass').value = '0000';
      window.doLogin();
```

### 11.3 Admin re-login (~line 323-324) — OLD

```js
      doc.getElementById('login-pin').value = '1234';
      window.doLogin();
```

### 11.3 Admin re-login — NEW

```js
      doc.getElementById('login-user').value = 'admin';
      doc.getElementById('login-pass').value = '1234';
      window.doLogin();
```

NOTE: suite me `session.name === 'Shop Owner'` jaisi koi aur assertion ho
to use `'admin'` username / `'Admin'` name se badlein. Dashboard card count
(15) unchanged rehta hai (§10.1).

## 12. CSS additions

Koi nayi CSS zaroori nahi — module maujooda classes reuse karta hai
(`.card`, `.tbl`, `.btn`, `.btn-green/blue/amber/red/ghost`, `.btn-sm`,
`.badge`, `.grid2`, `.row`, `.mb`, `.mt`, `.empty`, `.small`). Lock badge
aur role badges inline styles use karte hain (theme colours:
green `#15803D`, gold `#D97706`).

## 13. Design decisions (WS3)

1. **Hashing**: salted iterated cyrb53 (2000 rounds, sync, jsdom-testable).
   Plaintext PINs se behtar hai; `hashVer` field Phase 4 PBKDF2 upgrade ke
   liye rakha hai (verify-then-rehash se transparent migration).
2. **Users sync hote hain** (sheet + file merge) taake phone aur PC par
   wahi users hon. Sirf salted hashes sync hote hain.
3. **Delete nahi, deactivate**: user delete karne se login history /
   logs ke references toot jate — is liye sirf deactivate hai.
4. **Aakhri Admin** ko deactivate/demote nahi kiya ja sakta (lockout se
   bachao).
5. **Wipe users bachata hai** — warna wipe ke baad koi login nahi kar
   sakega.
6. **Date widget sirf masla ho to dikhta hai** — saaf dashboard par clutter
   nahi.
7. **Upgrade path**: purani install ka Admin PIN pehli dafa admin user ka
   password ban jata hai (migrateDB) — Akbar ko dobara setup nahi karna.
   Start date upgrade par sab se purani entry ki date hoti hai (false
   flags se bachao).

## 14. Open questions (parent / Akbar ke liye)

1. **Purchase permission?** 5 permissions me purchase nahi hai — purchase
   Admin-only rakha hai (pehle jaisa). Kya 6th permission `'purchase'`
   chahiye taake kisi staff ko purchase ki ijazat di ja sake?
2. **Staff ko apna password badalne ki ijazat** Users view se hai — lekin
   Users view Admin-only hai. Staff apna password kahan se badle? Options:
   (a) sidebar me "Apna Password" link sab ke liye, (b) Users view staff ko
   read-only + change-password ke saath. Mera mashwara: (a).
3. **Login history retention**: 500 entries cap rakha hai. Theek hai?
4. **Failed-login lockout** (e.g. 5 ghalat koshish = 5 min lock) is module
   me nahi hai — chahiye to Phase 4 / baad me add ho sakta hai.
